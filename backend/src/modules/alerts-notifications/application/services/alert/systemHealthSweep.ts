// The product reports its own problems: every tick it reads its counters
// and the dead letter table, then opens or clears one alert per check in
// every organization that has a system_health rule. Symptom first, action
// next to it, one open alert per check, cleared when the condition is gone.

import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../../platform/config';
import {
    type DeploymentMode,
    peekDeploymentMode
} from '../../../../../platform/config/services/configDeploymentMode.service';
import * as PostgresProvider from '../../../../../platform/database/PostgresProvider';
import * as Observability from '../../../../../platform/observability/Observability';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {runInTenantScope} from '../../../../../platform/shared/services/logScope';
import {IdentityAccessDirectoryFacade} from '../../../../identity-access/public/facade/identityAccess.directory.facade';
import {AlertEngine} from '../AlertEngine';
import {
    countOpenRejectedBlocksAll,
    countOpenRejectedBlocksByOrg,
    readEmSyncOldestId
} from '../ports/energySyncHealth.slot';
import {
    type HealthCheckResult,
    type HealthPublicationStore,
    makeHealthPublicationStore
} from './healthPublicationStore';

import type {CounterName} from '../../../../../platform/observability/services/counters';

export type {HealthCheckResult} from './healthPublicationStore';

/** Leader gate name of the system health sweep worker. */
export const SYSTEM_HEALTH_SWEEP_LEADER_NAME = 'system-health-sweep';
const KIND = 'system_health';

export interface HealthCheckInputs {
    counters: (name: CounterName) => number;
    openRejectedBlocks: () => Promise<number>;
    emSyncOldestId: () => Promise<string | null>;
    rejectedBlocksMin: number;
    rebuildSlowMin: number;
    counterResetEpoch?: number;
}

const REJECTED_CHECK = 'em-sync-rejected-open';

async function organizationsWithRule(): Promise<string[]> {
    const result = await PostgresProvider.callMethod(
        'notifications.fn_alert_orgs_with_kind',
        {p_kind: KIND}
    );
    const rows = (result?.rows ?? []) as Array<{organization_id: string}>;
    return rows.map((row) => row.organization_id);
}

export interface HealthAudience {
    receivesInstanceChecks: (organizationId: string) => boolean;
    ownRejectedBlocks: (organizationId: string) => number;
    rejectedBlocksMin: number;
}

const EVERYONE: HealthAudience = {
    receivesInstanceChecks: () => true,
    ownRejectedBlocks: () => 0,
    rejectedBlocksMin: 1
};

function enqueueTransition(
    transitions: HealthCheckResult[],
    result: HealthCheckResult,
    previous?: boolean
): void {
    const latest = transitions.at(-1)?.firing ?? previous;
    if (latest !== result.firing) transitions.push(result);
    if (transitions.length > 3) transitions.splice(1, 2);
}

/** What the system health sweep offers: the checks, their publication and one whole sweep. */
export interface SystemHealthSweep {
    rejectedBlocksResult(rejected: number, min: number): HealthCheckResult;
    runHealthChecks(inputs: HealthCheckInputs): Promise<HealthCheckResult[]>;
    receivesInstanceChecks(
        organizationId: string,
        mode: DeploymentMode | null,
        topology: {clientOrgId?: string; platformOrgId?: string}
    ): boolean;
    publishHealthChecks(
        results: HealthCheckResult[],
        organizations: string[],
        report?: AlertEngine['reportSystemHealth'],
        audience?: HealthAudience,
        store?: HealthPublicationStore
    ): Promise<void>;
    resetSystemHealthStateForTests(): void;
    runSystemHealthSweep(): Promise<void>;
}

/** Runs the system health checks and publishes them to every organization with a system_health rule; holds the per-tick and retry state. */
@Injectable()
export class SystemHealthSweepService implements SystemHealthSweep {
    private readonly logger = getLogger('system-health');

    // A counter that grew since the last tick means the condition is live now.
    private readonly lastSeen = new Map<CounterName, number>();
    private counterResetEpoch: number | undefined;

    // Read from Redis, so it holds whichever process drains the stream.
    // The same oldest entry one tick later means nothing drained it for a whole tick.
    private lastEmSyncOldestId: string | null = null;

    // Last state sent per org and check, so only changes are sent.
    private readonly sentState = new Map<string, boolean>();

    private readonly pendingState = new Map<string, HealthCheckResult[]>();
    private readonly unstoredState = new Map<string, HealthCheckResult[]>();
    private publication = Promise.resolve();

    public constructor(
        private readonly engine: AlertEngine,
        private readonly identityAccessDirectory: IdentityAccessDirectoryFacade
    ) {}

    private grewSinceLastTick(
        read: HealthCheckInputs['counters'],
        name: CounterName
    ): number {
        const current = read(name);
        const previous = this.lastSeen.get(name) ?? current;
        this.lastSeen.set(name, current);
        return current < previous ? current : current - previous;
    }

    public rejectedBlocksResult(
        rejected: number,
        min: number
    ): HealthCheckResult {
        return {
            check: REJECTED_CHECK,
            firing: rejected >= min,
            title: 'Rejected meter blocks are waiting',
            message: `${rejected} meter history blocks were refused by the database and are kept aside.`,
            metric: 'device_em.sync_rejected open rows',
            value: rejected,
            action: 'Open the rejected blocks list, fix the cause, then queue them again.'
        };
    }

    public async runHealthChecks(
        inputs: HealthCheckInputs
    ): Promise<HealthCheckResult[]> {
        if (this.counterResetEpoch !== inputs.counterResetEpoch) {
            for (const name of this.lastSeen.keys()) this.lastSeen.set(name, 0);
            this.counterResetEpoch = inputs.counterResetEpoch;
        }
        const rejected = await inputs.openRejectedBlocks().catch((err) => {
            this.logger.warn('rejected meter blocks read failed', {err});
            return undefined;
        });
        const oldestId = await inputs.emSyncOldestId().catch((err) => {
            this.logger.warn('em-sync oldest entry read failed', {err});
            return undefined;
        });
        const emSyncStalled =
            oldestId != null && oldestId === this.lastEmSyncOldestId;
        if (oldestId !== undefined) this.lastEmSyncOldestId = oldestId;
        const oldestAgeSeconds = oldestId
            ? Math.max(
                  0,
                  Math.round(
                      (Date.now() - Number.parseInt(oldestId, 10)) / 1000
                  )
              )
            : 0;
        const dropped = this.grewSinceLastTick(
            inputs.counters,
            'em_stats_data_dropped'
        );
        const spilled = this.grewSinceLastTick(
            inputs.counters,
            'em_stats_overflow_spilled'
        );
        const saturated = this.grewSinceLastTick(
            inputs.counters,
            'audit_overflow_saturated'
        );
        const slowRebuilds = this.grewSinceLastTick(
            inputs.counters,
            'authz_rebuild_slow_total'
        );
        const counterReadingsDropped = this.grewSinceLastTick(
            inputs.counters,
            'em_counter_reading_data_dropped'
        );
        const clockSkewSkipped = this.grewSinceLastTick(
            inputs.counters,
            'em_counter_reading_clock_skew_skipped'
        );
        return [
            ...(rejected === undefined
                ? []
                : [
                      this.rejectedBlocksResult(
                          rejected,
                          inputs.rejectedBlocksMin
                      )
                  ]),
            {
                check: 'em-stats-dropped',
                firing: dropped > 0,
                title: 'Live energy readings were lost',
                message: `${dropped} live energy rows were dropped because the database stayed unreachable past the age limit.`,
                metric: 'fm_em_stats_data_dropped_total',
                value: dropped,
                action: 'Check the database. Readings older than the age limit cannot be recovered.'
            },
            {
                check: 'em-stats-overflow',
                firing: spilled > 0,
                title: 'Live energy readings are waiting in Redis',
                message: `${spilled} batches of live energy rows moved to the overflow stream because the database is slow or down.`,
                metric: 'fm_em_stats_overflow_spilled_total',
                value: spilled,
                action: 'Check the database. The rows are written once it accepts writes again.'
            },
            {
                check: 'audit-overflow-saturated',
                firing: saturated > 0,
                title: 'Audit log overflow is full',
                message:
                    'The audit overflow stream reached its cap. New audit entries that do not fit are refused.',
                metric: 'fm_audit_overflow_saturated_total',
                value: saturated,
                action: 'Restore database throughput so the audit drainer can catch up.'
            },
            {
                check: 'authz-rebuild-slow',
                firing: slowRebuilds >= inputs.rebuildSlowMin,
                title: 'Access checks are rebuilding slowly',
                message: `${slowRebuilds} access-rebuild reads were slower than the limit in the last minute.`,
                metric: 'fm_authz_rebuild_slow_total',
                value: slowRebuilds,
                action: 'Run ANALYZE on the device, group, location and tag tables, then check the database load.'
            },
            {
                check: 'em-counter-readings-dropped',
                firing: counterReadingsDropped > 0,
                title: 'Meter counter readings for bills were lost',
                message: `${counterReadingsDropped} meter counter readings were dropped because the database stayed unreachable and the memory bound was reached.`,
                metric: 'em_counter_reading_data_dropped',
                value: counterReadingsDropped,
                action: 'Check the database. A meter cannot send a past counter again, so bills for the lost steps fall back to the minute records.'
            },
            {
                check: 'em-counter-reading-clock-skew',
                firing: clockSkewSkipped > 0,
                title: 'Meter counter readings skipped for a wrong meter clock',
                message: `${clockSkewSkipped} meter counter readings were skipped because the meter clock was more than 15 minutes from the receive time.`,
                metric: 'em_counter_reading_clock_skew_skipped',
                value: clockSkewSkipped,
                action: 'Check time sync (SNTP) on the meters named in the server log. Their bills fall back to the minute records until the clock is right.'
            },
            ...(oldestId === undefined
                ? []
                : [
                      {
                          check: 'em-sync-stalled',
                          firing: emSyncStalled,
                          title: 'Meter history is not being saved',
                          message: `The oldest meter history entry in Redis has waited ${oldestAgeSeconds} seconds and was not saved since the last check.`,
                          metric: 'fm_stream_oldest_age_seconds{stream="em-sync-buffer"}',
                          value: oldestAgeSeconds,
                          action: 'Check the em-sync drainer errors in the server log and the database. The entries stay in Redis until they are saved.'
                      }
                  ])
        ];
    }

    // In shared SaaS, instance-wide checks go only to the client and platform orgs.
    public receivesInstanceChecks(
        organizationId: string,
        mode: DeploymentMode | null,
        topology: {clientOrgId?: string; platformOrgId?: string}
    ): boolean {
        if (mode !== 'shared_saas') return true;
        return (
            organizationId === topology.clientOrgId ||
            organizationId === topology.platformOrgId
        );
    }

    private viewFor(
        organizationId: string,
        result: HealthCheckResult,
        audience: HealthAudience
    ): {result: HealthCheckResult; resolveIfUnknown: boolean} {
        if (audience.receivesInstanceChecks(organizationId)) {
            return {result, resolveIfUnknown: false};
        }
        if (result.check === REJECTED_CHECK) {
            return {
                result: this.rejectedBlocksResult(
                    audience.ownRejectedBlocks(organizationId),
                    audience.rejectedBlocksMin
                ),
                resolveIfUnknown: false
            };
        }
        return {result: {...result, firing: false}, resolveIfUnknown: true};
    }

    public publishHealthChecks(
        results: HealthCheckResult[],
        organizations: string[],
        report: AlertEngine['reportSystemHealth'] = this.engine.reportSystemHealth.bind(
            this.engine
        ),
        audience: HealthAudience = EVERYONE,
        store?: HealthPublicationStore
    ): Promise<void> {
        const next = this.publication.then(() =>
            this.publishAcceptedHealthChecks(
                results,
                organizations,
                report,
                audience,
                store
            )
        );
        // The queue goes on after a failed run; the caller gets that error from `next`.
        this.publication = next.then(
            () => undefined,
            () => undefined
        );
        return next;
    }

    private async publishAcceptedHealthChecks(
        results: HealthCheckResult[],
        organizations: string[],
        report: AlertEngine['reportSystemHealth'] = this.engine.reportSystemHealth.bind(
            this.engine
        ),
        audience: HealthAudience = EVERYONE,
        store?: HealthPublicationStore
    ): Promise<void> {
        const current = new Set(organizations);
        for (const key of this.unstoredState.keys()) {
            if (!current.has(key.slice(0, key.lastIndexOf('|'))))
                this.unstoredState.delete(key);
        }
        for (const organizationId of organizations) {
            for (const result of results) {
                const view = this.viewFor(organizationId, result, audience);
                const key = `${organizationId}|${view.result.check}`;
                const transitions = this.unstoredState.get(key) ?? [];
                enqueueTransition(transitions, view.result);
                this.unstoredState.set(key, transitions);
            }
        }
        let revision: string | null = null;
        let sequence = 0;
        if (store) {
            const loaded = await store.read();
            revision = loaded.revision;
            sequence = loaded.state.sequence;
            this.sentState.clear();
            for (const [key, value] of loaded.state.sent)
                this.sentState.set(key, value);
            this.pendingState.clear();
            for (const [key, value] of loaded.state.pending)
                this.pendingState.set(key, value);
        }
        const persist = async () => {
            if (store)
                revision = await store.write(revision, {
                    sequence,
                    sent: [...this.sentState],
                    pending: [...this.pendingState]
                });
        };
        for (const [key, observations] of this.unstoredState) {
            const transitions = this.pendingState.get(key) ?? [];
            for (const result of observations) {
                if (
                    transitions.at(-1)?.firing === result.firing ||
                    (transitions.length === 0 &&
                        this.sentState.get(key) === result.firing)
                )
                    continue;
                const organizationId = key.slice(0, key.lastIndexOf('|'));
                if (
                    transitions.length === 0 &&
                    this.sentState.get(key) === undefined &&
                    !result.firing &&
                    !this.viewFor(organizationId, result, audience)
                        .resolveIfUnknown
                )
                    continue;
                if (!Number.isSafeInteger(sequence + 1))
                    throw Error('System health publication sequence exhausted');
                enqueueTransition(
                    transitions,
                    store
                        ? {...result, publicationSequence: ++sequence}
                        : result,
                    this.sentState.get(key)
                );
            }
            this.pendingState.set(key, transitions);
        }
        for (const states of [this.sentState, this.pendingState]) {
            for (const key of states.keys()) {
                if (!current.has(key.slice(0, key.lastIndexOf('|'))))
                    states.delete(key);
            }
        }
        await persist();
        this.unstoredState.clear();
        const failures: unknown[] = [];
        for (const organizationId of organizations) {
            const requested = results.map((result) =>
                this.viewFor(organizationId, result, audience)
            );
            for (const view of requested) {
                const key = `${organizationId}|${view.result.check}`;
                const transitions = this.pendingState.get(key) ?? [];
                while (transitions.length) {
                    const result = transitions[0];
                    const was = this.sentState.get(key);
                    if (
                        was === result.firing ||
                        (was === undefined &&
                            !result.firing &&
                            !view.resolveIfUnknown)
                    ) {
                        transitions.shift();
                        continue;
                    }
                    const {firing, ...event} = result;
                    try {
                        await runInTenantScope(organizationId, () =>
                            report(organizationId, {
                                status: firing ? 'firing' : 'resolved',
                                ...event
                            })
                        );
                    } catch (err) {
                        failures.push(err);
                        break;
                    }
                    this.sentState.set(key, firing);
                    transitions.shift();
                    await persist();
                }
                if (transitions.length === 0) this.pendingState.delete(key);
            }
        }
        await persist();
        if (failures.length)
            throw new AggregateError(
                failures,
                'System health publication failed'
            );
    }

    public resetSystemHealthStateForTests(): void {
        this.lastSeen.clear();
        this.counterResetEpoch = undefined;
        this.sentState.clear();
        this.pendingState.clear();
        this.unstoredState.clear();
        this.publication = Promise.resolve();
        this.lastEmSyncOldestId = null;
    }

    private async healthAudience(): Promise<HealthAudience> {
        const mode = peekDeploymentMode();
        const topology = this.identityAccessDirectory.getDeploymentTopology();
        const own =
            mode === 'shared_saas'
                ? await countOpenRejectedBlocksByOrg()
                : new Map<string, number>();
        return {
            receivesInstanceChecks: (organizationId) =>
                this.receivesInstanceChecks(organizationId, mode, topology),
            ownRejectedBlocks: (organizationId) => own.get(organizationId) ?? 0,
            rejectedBlocksMin: tuning.alert.systemHealthRejectedBlocksMin
        };
    }

    /** One sweep: reads the organizations, audience and checks, then publishes. The worker runs it on its timer. */
    public async runSystemHealthSweep(): Promise<void> {
        const organizations = await organizationsWithRule();
        if (organizations.length === 0) {
            await this.publishHealthChecks(
                [],
                [],
                this.engine.reportSystemHealth.bind(this.engine),
                EVERYONE,
                makeHealthPublicationStore()
            );
            return;
        }
        const audience = await this.healthAudience();
        const results = await this.runHealthChecks({
            counters: Observability.getCounter,
            counterResetEpoch: Observability.getCounterResetEpoch(),
            openRejectedBlocks: countOpenRejectedBlocksAll,
            emSyncOldestId: readEmSyncOldestId,
            rejectedBlocksMin: tuning.alert.systemHealthRejectedBlocksMin,
            rebuildSlowMin: tuning.alert.systemHealthRebuildSlowMin
        });
        await this.publishHealthChecks(
            results,
            organizations,
            this.engine.reportSystemHealth.bind(this.engine),
            audience,
            makeHealthPublicationStore()
        );
    }
}
