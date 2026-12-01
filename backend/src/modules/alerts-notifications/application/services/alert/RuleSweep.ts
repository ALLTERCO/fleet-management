// RuleSweep — periodic, leader-gated evaluation of time/absence kinds
// (heartbeat, rate_of_change, stuck_sensor) that no device event can trigger.
// Reads in-memory devices, fires synthetic matches through the engine.

import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../../platform/config/tuning';
import * as PostgresProvider from '../../../../../platform/database/PostgresProvider';
import {countDbCalls} from '../../../../../platform/database/services/databaseDbCallCount.service';
import {runAsDbWorkload} from '../../../../../platform/database/services/databaseDbWorkPriority.service';
import * as Observability from '../../../../../platform/observability/Observability';
import {ObservabilityRecorder} from '../../../../../platform/observability/services/observabilityRecorder.service';
import {BoundedMap} from '../../../../../platform/shared/services/boundedMap';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {logTenantEvent} from '../../../../../platform/shared/services/logging/tenantLogEvent';
import {runInTenantScope} from '../../../../../platform/shared/services/logScope';
import {pickAggregateBucket} from '../../../../../platform/shared/utils/bucketPick';
import {DeviceConnectionCredentialsFacade} from '../../../../device-connection/public/facade/deviceConnection.credentials.facade';
import {DevicesEventsFacade} from '../../../../devices/public/facade/devices.events.facade';
import {DevicesReadsFacade} from '../../../../devices/public/facade/devices.reads.facade';
import {DevicesRegistryFacade} from '../../../../devices/public/facade/devices.registry.facade';
import {VirtualDevicesReadsFacade} from '../../../../virtual-devices/public/facade/virtualDevices.reads.facade';
import {
    credentialExpiringFingerprint,
    synthesizeCredentialExpiring
} from '../../utils/alert/evaluators/credentialExpiring';
import {buildDeviceOfflineMatch} from '../../utils/alert/evaluators/deviceOffline';
import {synthesizeEnergyConsumptionThreshold} from '../../utils/alert/evaluators/energyConsumptionThreshold';
import {synthesizeHeartbeatMiss} from '../../utils/alert/evaluators/heartbeat';
import {synthesizeRateOfChangeMiss} from '../../utils/alert/evaluators/rateOfChange';
import {ruleFieldKey} from '../../utils/alert/evaluators/ruleFieldCache';
import {synthesizeStuckSensorMiss} from '../../utils/alert/evaluators/stuckSensor';
import {matchesScope} from '../../utils/alert/scope';
import {ALERT_STATES_ALREADY_FIRING} from '../../utils/alert/states';
import {
    computeRate,
    heartbeatMissed,
    type Sample,
    sampleAtOrBefore,
    stuckFor
} from '../../utils/alert/sweepSampling';
import {
    BLUETOOTH_KIND,
    type LoadedAlertRule,
    type MatchResult
} from '../../utils/alert/types';
import {OutboxWorker} from '../../workers/delivery/OutboxWorker';
import {
    AlertEngine,
    offlineForSecOf,
    type PreparedAlertResolution
} from '../AlertEngine';
import {queryContributors} from '../ports/attributeWindow.slot';
import {readCostBudgetSpend} from '../ports/costBudgetSpend.slot';
import {
    claimCostBudgetThreshold,
    costBudgetConfig,
    costBudgetThresholdMatch,
    crossedCostBudgetThresholds,
    releaseCostBudgetThresholdClaim,
    selectCostBudgetTargetDevice
} from './costBudget';
import {capabilityViewOf, deviceSupportsKind} from './deviceCapability';
import {
    deviceSnapshotFromStoredRow,
    promotedComponentsByGateway,
    storedDeviceSnapshots
} from './deviceSnapshots';
import {readNumber} from './evaluators/shared';
import {
    canonicalAlertFingerprint,
    canonicalizeAlertMatch,
    type LogicalDeviceHint
} from './logicalDeviceFingerprint';
import {OpenAlertSet} from './openAlertSet';
import {
    approachingNewPeakConfig,
    approachingNewPeakMatch,
    isPastRecordDeadline,
    latestRoleReadingAt,
    readDemandPeakComparison,
    readingIsFromLocalToday,
    recordIncompleteConfig,
    recordIncompleteMatch
} from './operationalHistory';
import {
    bluetoothDevicesForPresence,
    deviceReachability,
    type ReachabilityInput
} from './reachability';
import {type StoredPresenceRow, storedDevicePresence} from './storedPresence';
import {SubjectMembershipResolver} from './subjectForEvent';
import {type SweepPacer, SweepTick} from './sweepPacer';
import {OrgRotation, orderRulesByLastAttempt} from './sweepRotation';

import type {
    AlertRuleKind,
    ScopeSelector
} from '../../../../../types/api/alert';
import type {BluetoothDeviceDto} from '../../../../../types/api/virtualdevice';
import type {LiveDevice} from '../../../../devices/public/types/devices.device.types';

/** Leader-gate name the scheduled sweep runs under. */
export const RULE_SWEEP_LEADER_NAME = 'alert-sweep';

/** Kinds whose trigger is time/absence-based, so only the sweep can fire them. */
export const SWEEP_KINDS: readonly AlertRuleKind[] = [
    'device_offline',
    'heartbeat',
    'energy_consumption_threshold',
    'cost_budget_threshold',
    'record_incomplete',
    'approaching_new_peak',
    'rate_of_change',
    'stuck_sensor',
    'credential_expiring'
];

export interface BoundedSweepResult {
    completed: number;
    deadlineReached: boolean;
}

function sweepOptions(tick: SweepTick) {
    return {
        concurrency: tuning.alert.sweepConcurrency,
        batchSize: tuning.alert.sweepBatchSize,
        deadlineMs: tick.deadlineMs,
        pacer: tick.pacer
    };
}

interface PreparedSweepCleanup {
    prepared: PreparedAlertResolution;
    beforeCleanup?: PreparedAlertResolution;
    device: LogicalDeviceHint;
}

type SweepAlertResolver = ReturnType<AlertEngine['createSweepAlertResolver']>;

interface SweepOrgRow {
    organization_id: string;
}

const STUCK_CACHE_MAX = 50_000;
const STUCK_CACHE_TTL_MS = 25 * 60 * 60 * 1000;

// Resend guard: a still-true condition is re-upserted at most once per window,
// so a continuously-failing rule doesn't write an inbox row every tick.
const RESEND_DEFAULT_SEC = 300;

function deviceHint(device: LiveDevice): LogicalDeviceHint {
    return {deviceId: device.id, externalId: device.shellyID};
}

function noDataMatch(
    rule: LoadedAlertRule,
    shellyID: string,
    context: Record<string, unknown>
): MatchResult {
    return {
        fingerprintV2: `rule:${rule.id}:device:${shellyID}:no_data`,
        title: `${shellyID} has no data`,
        message: `Rule "${rule.name}" could not evaluate because required data is missing.`,
        subject: {type: 'device', id: shellyID},
        context: {shellyID, ...context}
    };
}

function evaluationErrorMatch(
    rule: LoadedAlertRule,
    shellyID: string,
    err: unknown
): MatchResult {
    const message = err instanceof Error ? err.message : String(err);
    return {
        fingerprintV2: `rule:${rule.id}:device:${shellyID}:evaluation_error`,
        title: `${shellyID} alert evaluation error`,
        message: `Rule "${rule.name}" could not be evaluated.`,
        subject: {type: 'device', id: shellyID},
        context: {shellyID, error: message}
    };
}

interface StuckConfig {
    component: string;
    field: string;
    notChangedForSec: number;
}

function readStuckConfig(config: Record<string, unknown>): StuckConfig | null {
    const {component, field, notChangedForSec} = config;
    if (typeof component !== 'string' || typeof field !== 'string') return null;
    if (typeof notChangedForSec !== 'number') return null;
    return {component, field, notChangedForSec};
}

const RATE_HISTORY_MAX = 64;

interface RateConfig {
    component: string;
    field: string;
    deltaValue: number;
    windowSec: number;
}

type ThresholdOperator = 'gt' | 'gte' | 'lt' | 'lte';

interface EnergyConsumptionConfig {
    windowSec: number;
    operator: ThresholdOperator;
    thresholdKWh: number;
    clearThresholdKWh?: number;
    minSamples?: number;
}

function isThresholdOperator(v: unknown): v is ThresholdOperator {
    return v === 'gt' || v === 'gte' || v === 'lt' || v === 'lte';
}

function readEnergyConsumptionConfig(
    config: Record<string, unknown>
): EnergyConsumptionConfig | null {
    const {windowSec, operator, thresholdKWh, clearThresholdKWh, minSamples} =
        config;
    if (typeof windowSec !== 'number') return null;
    if (!isThresholdOperator(operator)) return null;
    if (typeof thresholdKWh !== 'number') return null;
    return {
        windowSec,
        operator,
        thresholdKWh,
        clearThresholdKWh:
            typeof clearThresholdKWh === 'number'
                ? clearThresholdKWh
                : undefined,
        minSamples: typeof minSamples === 'number' ? minSamples : undefined
    };
}

function thresholdMatches(
    operator: ThresholdOperator,
    current: number,
    threshold: number
): boolean {
    switch (operator) {
        case 'gt':
            return current > threshold;
        case 'gte':
            return current >= threshold;
        case 'lt':
            return current < threshold;
        case 'lte':
            return current <= threshold;
    }
}

async function readConsumptionWindowKWh(
    organizationId: string,
    shellyID: string,
    from: Date,
    to: Date,
    virtualDevicesReads: VirtualDevicesReadsFacade
): Promise<{consumptionKWh: number; sampleCount: number} | null> {
    return (
        (
            await readConsumptionWindowsKWh(
                organizationId,
                [shellyID],
                from,
                to,
                virtualDevicesReads
            )
        ).get(shellyID) ?? null
    );
}

async function readConsumptionWindowsKWh(
    organizationId: string,
    shellyIDs: readonly string[],
    from: Date,
    to: Date,
    virtualDevicesReads: VirtualDevicesReadsFacade
): Promise<Map<string, {consumptionKWh: number; sampleCount: number}>> {
    if (shellyIDs.length === 0) return new Map();
    const bucket = pickAggregateBucket(to.getTime() - from.getTime());
    const rows = await queryContributors({
        shellyIDs: [
            ...new Set(shellyIDs.filter((id) => !id.startsWith('vdev_')))
        ],
        from,
        to,
        bucket,
        metric: 'consumption',
        aggregation: 'sum'
    });
    const out = new Map<
        string,
        {consumptionKWh: number; sampleCount: number}
    >();
    for (const row of rows) {
        out.set(row.shellyID, {
            consumptionKWh: row.value,
            sampleCount: row.sampleCount
        });
    }
    for (const [
        externalId,
        reading
    ] of await virtualDevicesReads.readVirtualConsumptionWindowsKWh(
        organizationId,
        shellyIDs,
        from,
        to,
        bucket
    )) {
        out.set(externalId, reading);
    }
    return out;
}

function readRateConfig(config: Record<string, unknown>): RateConfig | null {
    const {component, field, deltaValue, windowSec} = config;
    if (typeof component !== 'string' || typeof field !== 'string') return null;
    if (typeof deltaValue !== 'number' || typeof windowSec !== 'number') {
        return null;
    }
    return {component, field, deltaValue, windowSec};
}

// A sleeping device reports on its wakeup_period; judge against that so a
// normal sleep is not read as a miss.
function effectiveInterval(device: LiveDevice, configSec: number): number {
    if (!device.profile.flags.isBattery) return configSec;
    const wakeup = readNumber(
        device.status as Record<string, unknown>,
        'sys.wakeup_period'
    );
    return wakeup !== null ? Math.max(configSec, wakeup) : configSec;
}

const EXPIRING_PAGE = 500;
const EXPIRING_DEFAULT_DAYS = 30;
const DAY_MS = 86_400_000;

interface CredentialExpiringDeps {
    listExpiring: DeviceConnectionCredentialsFacade['listExpiringCredentials'];
    fire: (
        rule: LoadedAlertRule,
        match: MatchResult,
        now: number,
        device: LogicalDeviceHint
    ) => Promise<void>;
}

// One credential query per rule per tick, then one decision per device.
async function loadExpiringByExternalId(
    organizationId: string,
    withinDays: number,
    deps: CredentialExpiringDeps
): Promise<Map<string, string>> {
    const byExternalId = new Map<string, string>();
    let offset = 0;
    for (;;) {
        const page = await deps.listExpiring({
            organizationId,
            withinDays,
            limit: EXPIRING_PAGE,
            offset
        });
        for (const item of page.items) {
            if (!item.expectedExternalId || !item.notAfter) continue;
            const known = byExternalId.get(item.expectedExternalId);
            // Two active keys on one device: warn on the one ending first.
            if (known && Date.parse(known) <= Date.parse(item.notAfter))
                continue;
            byExternalId.set(item.expectedExternalId, item.notAfter);
        }
        offset += page.items.length;
        if (page.items.length === 0 || offset >= page.total) {
            return byExternalId;
        }
    }
}

function daysUntil(endsAt: string, now: number): number {
    return Math.max(0, Math.ceil((Date.parse(endsAt) - now) / DAY_MS));
}

const TICK_KINDS: ReadonlySet<AlertRuleKind> = new Set([
    'device_offline',
    'stuck_sensor',
    'rate_of_change',
    'heartbeat',
    'energy_consumption_threshold',
    'cost_budget_threshold',
    'record_incomplete',
    'approaching_new_peak',
    'credential_expiring'
]);

interface OfflineSweep {
    rule: LoadedAlertRule;
    organizationId: string;
    bluetooth: ReadonlyMap<string, BluetoothDeviceDto>;
    cleanup: SweepAlertResolver;
    tick: SweepTick;
    /** A scheduled tick writes only state changes; an explicit run rewrites every state. */
    changeOnly: boolean;
}

interface OfflineVerdict {
    beforeCleanup?: PreparedAlertResolution;
    write?: () => Promise<void>;
}

function presenceHint(row: StoredPresenceRow): LogicalDeviceHint {
    return {deviceId: row.id, externalId: row.external_id};
}

// The offline match of one device, with the context of its state.
function offlineMatch(
    rule: LoadedAlertRule,
    shellyID: string,
    name: string | undefined
): (context?: Record<string, unknown>) => MatchResult {
    return (context: Record<string, unknown> = {}) =>
        buildDeviceOfflineMatch(rule.id, rule.name, shellyID, name, context);
}

// The open-alert set follows local writes, operator actions and peer signals, so it knows what the store holds.
function storedOfflineFingerprint(
    rule: LoadedAlertRule,
    hint: LogicalDeviceHint
): Promise<string> {
    return canonicalAlertFingerprint(
        rule.organizationId,
        rule.id,
        buildDeviceOfflineMatch(rule.id, rule.name, hint.externalId, undefined)
            .fingerprintV2,
        hint
    );
}

// The rule watches one gateway component that a BLU row now owns.
function readingPromotedAway(
    rule: LoadedAlertRule,
    device: LiveDevice,
    promoted: ReadonlyMap<string, ReadonlySet<string>>
): boolean {
    const component = rule.config.component;
    if (typeof component !== 'string') return false;
    return promoted.get(device.shellyID)?.has(component) ?? false;
}

// Adds the stored BLU and virtual rows the collector does not hold. A reading
// a BLU row took over from its gateway is judged on the BLU row only, so one
// silence or one stuck value never fires twice.
async function addStoredSubjects(
    organizationId: string,
    devices: LiveDevice[],
    storedPresence: readonly StoredPresenceRow[],
    tick: SweepTick,
    devicesRegistry: DevicesRegistryFacade,
    virtualDevicesReads: VirtualDevicesReadsFacade
): Promise<Map<string, Set<string>>> {
    const promoted = new Map<string, Set<string>>();
    const seen = new Set(devices.map((device) => device.shellyID));
    const presenceByExternalId = new Map(
        storedPresence.map((row) => [row.external_id, row])
    );
    const storedRows = await storedDeviceSnapshots(
        organizationId,
        devicesRegistry,
        virtualDevicesReads
    );
    tick.noteRowsRead(storedRows.length);
    for (const [gateway, keys] of promotedComponentsByGateway(storedRows))
        promoted.set(gateway, keys);
    for (const row of storedRows) {
        const projected =
            row.external_id.startsWith('vdev_') || row.kind === BLUETOOTH_KIND;
        if (!projected || seen.has(row.external_id)) continue;
        const snapshot = deviceSnapshotFromStoredRow(row);
        const presence = presenceByExternalId.get(row.external_id);
        devices.push({
            ...snapshot,
            ...(presence?.last_seen
                ? {lastReportTs: new Date(presence.last_seen).getTime()}
                : {})
        } as LiveDevice);
        seen.add(row.external_id);
    }
    return promoted;
}

/** How a bounded sweep runs its batches. */
export interface BoundedSweepOptions {
    concurrency: number;
    batchSize: number;
    deadlineMs: number;
    clock?: () => number;
    /** Spreads the batches of a scheduled tick over its window. */
    pacer?: SweepPacer;
}

/** What the rule sweep offers: its tick, its pacing and the bounded batch runner. */
export interface RuleSweep {
    resetOrgRotation(): void;
    runBoundedSweep<T, R = void>(
        tasks: readonly T[],
        run: (task: T) => Promise<R>,
        options: BoundedSweepOptions,
        completeBatch?: (results: readonly R[]) => Promise<void>
    ): Promise<BoundedSweepResult>;
    sweepSpreadMs(): number;
    scheduledSweepTick(startedAt: number, expectedUnits: number): SweepTick;
    shouldRunTick(state: {
        leader: boolean;
        enabled: boolean;
        inProgress: boolean;
    }): boolean;
    sweepOrgs(): Promise<string[]>;
    evaluateCredentialExpiringBatch(
        rule: LoadedAlertRule,
        devices: readonly LiveDevice[],
        tick: SweepTick,
        cleanup: SweepAlertResolver,
        deps?: CredentialExpiringDeps
    ): Promise<BoundedSweepResult>;
    runSweepForRules(
        organizationId: string,
        now: number,
        ruleIds?: readonly number[],
        tick?: SweepTick
    ): Promise<void>;
    runSweepTick(now: number, tick?: SweepTick): Promise<void>;
}

/** Runs the time and absence rule sweep and registers it with the alert engine. */
@Injectable()
export class RuleSweepService implements RuleSweep {
    private readonly logger = getLogger('RuleSweep');
    private readonly lastRuleCompletedAt = new Map<number, number>();
    // Bounded: a rule not seen for a day counts as never attempted and goes first.
    private readonly lastRuleAttemptedAt = new BoundedMap<number, number>({
        maxSize: 50_000,
        ttlMs: 25 * 60 * 60 * 1000
    });
    private readonly orgRotation = new OrgRotation();
    private readonly lastFire = new BoundedMap<string, number>({
        maxSize: 100_000,
        ttlMs: STUCK_CACHE_TTL_MS
    });
    // Last-changed per (rule, device, field). TTL outlasts the max window (24h).
    private readonly stuckSamples = new BoundedMap<
        string,
        {value: number; changedAt: number}
    >({maxSize: STUCK_CACHE_MAX, ttlMs: STUCK_CACHE_TTL_MS});
    // Capped value history per (rule, device, field). Rate is measured against a
    // sample ~windowSec old, so it is independent of the tick interval.
    private readonly rateHistory = new BoundedMap<string, Sample[]>({
        maxSize: 20_000,
        ttlMs: STUCK_CACHE_TTL_MS
    });

    // A rule created or enabled is judged at once by this sweep.
    public constructor(
        private readonly engine: AlertEngine,
        private readonly subjects: SubjectMembershipResolver,
        private readonly outboxWorker: OutboxWorker,
        private readonly openAlertSet: OpenAlertSet,
        private readonly devicesRegistry: DevicesRegistryFacade,
        private readonly devicesEvents: DevicesEventsFacade,
        private readonly virtualDevicesReads: VirtualDevicesReadsFacade,
        private readonly deviceConnectionCredentials: DeviceConnectionCredentialsFacade,
        private readonly devicesReads: DevicesReadsFacade,
        private readonly recorder: ObservabilityRecorder
    ) {
        this.engine.connectRuleSweep(
            (organizationId: string, now: number, ruleIds: number[]) =>
                this.runSweepForRules(organizationId, now, ruleIds)
        );
    }

    /** Memberships for a device, cached — so scoped sweep rules resolve correctly. */
    private async subjectFor(
        device: LiveDevice,
        organizationId: string,
        scope: ScopeSelector
    ) {
        return this.subjects.resolveSubjectForEvent(
            {
                kind: 'device_status_changed',
                organizationId,
                shellyID: device.shellyID,
                status: (device.status ?? {}) as Record<string, unknown>,
                device
            },
            PostgresProvider.callMethod,
            [scope]
        );
    }

    private async eligible(
        rule: LoadedAlertRule,
        device: LiveDevice,
        organizationId: string
    ): Promise<boolean> {
        if (
            !deviceSupportsKind(
                capabilityViewOf(device),
                rule.kind,
                rule.config
            )
        )
            return false;
        const subject = await this.subjectFor(
            device,
            organizationId,
            rule.scope
        );
        return matchesScope(rule.scope, subject);
    }

    /** Batch kinds: eligibility first; an eligibility failure is marked on its device. */
    private async eligibleBatchDevices(
        rule: LoadedAlertRule,
        devices: readonly LiveDevice[],
        organizationId: string,
        cleanup: SweepAlertResolver,
        tick: SweepTick
    ): Promise<{
        eligibleDevices: LiveDevice[];
        outcome: BoundedSweepResult;
    }> {
        const eligibleDevices: LiveDevice[] = [];
        const outcome = await this.runBoundedSweep(
            devices,
            async (device) => {
                try {
                    if (await this.eligible(rule, device, organizationId)) {
                        eligibleDevices.push(device);
                    }
                } catch (err) {
                    cleanup.assertActive();
                    await this.engine.markEvaluationState(
                        rule,
                        evaluationErrorMatch(rule, device.shellyID, err),
                        'evaluation_error',
                        false,
                        deviceHint(device)
                    );
                    this.recorder.incrementCounter(
                        'alert_sweep_evaluation_errors'
                    );
                }
            },
            sweepOptions(tick)
        );
        return {eligibleDevices, outcome};
    }

    private async completePreparedSweepResolutions(
        rule: LoadedAlertRule,
        cleanup: SweepAlertResolver,
        results: readonly (PreparedSweepCleanup | undefined)[]
    ): Promise<void> {
        await cleanup.dispatch();
        const engine = this.engine;
        const pending = results.filter(
            (result): result is PreparedSweepCleanup => result !== undefined
        );
        const concurrency = Math.min(
            Math.max(1, Math.floor(tuning.alert.sweepConcurrency)),
            pending.length
        );
        let next = 0;
        let firstError: unknown;
        async function worker(): Promise<void> {
            while (next < pending.length) {
                const result = pending[next++];
                try {
                    if (result.beforeCleanup) {
                        await cleanup.resolvePrepared(result.beforeCleanup);
                    }
                    await cleanup.resolvePrepared(result.prepared);
                } catch (err) {
                    try {
                        cleanup.assertActive();
                        await engine.markEvaluationState(
                            rule,
                            evaluationErrorMatch(
                                rule,
                                result.device.externalId,
                                err
                            ),
                            'evaluation_error',
                            false,
                            result.device
                        );
                        Observability.incrementCounter(
                            'alert_sweep_evaluation_errors'
                        );
                    } catch (completionError) {
                        firstError ??= completionError;
                    }
                }
            }
        }
        await Promise.all(Array.from({length: concurrency}, () => worker()));
        if (firstError !== undefined) throw firstError;
    }

    // One device of a batched sweep: evaluate, then hand the error fingerprint to the batch cleanup.
    private async evaluatePreparedDevice(
        rule: LoadedAlertRule,
        device: LiveDevice,
        cleanup: SweepAlertResolver,
        evaluate: () => Promise<string | undefined>
    ): Promise<PreparedSweepCleanup | undefined> {
        try {
            const beforeCleanupFingerprint = await evaluate();
            const beforeCleanup = beforeCleanupFingerprint
                ? await cleanup.prepare(
                      beforeCleanupFingerprint,
                      deviceHint(device)
                  )
                : undefined;
            const prepared = await cleanup.prepare(
                evaluationErrorMatch(rule, device.shellyID, '').fingerprintV2,
                deviceHint(device)
            );
            return {
                prepared,
                beforeCleanup,
                device: deviceHint(device)
            } satisfies PreparedSweepCleanup;
        } catch (err) {
            cleanup.assertActive();
            await this.engine.markEvaluationState(
                rule,
                evaluationErrorMatch(rule, device.shellyID, err),
                'evaluation_error',
                false,
                deviceHint(device)
            );
            this.recorder.incrementCounter('alert_sweep_evaluation_errors');
            return undefined;
        } finally {
            this.recorder.incrementCounter('alert_sweep_evaluated');
        }
    }

    private async markOfflineEvaluationError(
        sweep: OfflineSweep,
        row: StoredPresenceRow,
        err: unknown
    ): Promise<void> {
        sweep.cleanup.assertActive();
        await this.engine.markEvaluationState(
            sweep.rule,
            evaluationErrorMatch(sweep.rule, row.external_id, err),
            'evaluation_error',
            false,
            presenceHint(row)
        );
        this.recorder.incrementCounter('alert_sweep_evaluation_errors');
    }

    /** Starts the org rotation over; the scheduler calls it when it stops. */
    public resetOrgRotation(): void {
        this.orgRotation.reset();
    }

    /**
     * Schedules bounded batches without starting more work after the sweep
     * deadline. Already-started evaluations are allowed to finish.
     */
    public async runBoundedSweep<T, R = void>(
        tasks: readonly T[],
        run: (task: T) => Promise<R>,
        options: BoundedSweepOptions,
        completeBatch?: (results: readonly R[]) => Promise<void>
    ): Promise<BoundedSweepResult> {
        const clock = options.clock ?? Date.now;
        const concurrency = Math.max(1, Math.floor(options.concurrency));
        const batchSize = Math.max(1, Math.floor(options.batchSize));
        const {pacer} = options;
        let completed = 0;
        let active = 0;
        this.recorder.setGauge('alert_sweep_queue_size', tasks.length);
        this.recorder.setGauge('alert_sweep_active', 0);

        try {
            for (let offset = 0; offset < tasks.length; offset += batchSize) {
                const batch = tasks.slice(offset, offset + batchSize);
                if (clock() < options.deadlineMs)
                    await pacer?.admit(batch.length);
                if (pacer?.stopped || clock() >= options.deadlineMs) {
                    return {completed, deadlineReached: true};
                }
                let next = 0;
                let stopped = false;
                const results: R[] = [];
                async function worker(): Promise<void> {
                    while (
                        !stopped &&
                        next < batch.length &&
                        clock() < options.deadlineMs
                    ) {
                        const task = batch[next++];
                        active += 1;
                        Observability.setGauge('alert_sweep_active', active);
                        Observability.setGauge(
                            'alert_sweep_queue_size',
                            Math.max(0, tasks.length - completed - active)
                        );
                        try {
                            const result = await run(task);
                            results.push(result);
                            if (!completeBatch) {
                                completed += 1;
                                Observability.setGauge(
                                    'alert_sweep_queue_size',
                                    Math.max(
                                        0,
                                        tasks.length - completed - active
                                    )
                                );
                            }
                        } catch (error) {
                            stopped = true;
                            throw error;
                        } finally {
                            active -= 1;
                            Observability.setGauge(
                                'alert_sweep_active',
                                active
                            );
                            Observability.setGauge(
                                'alert_sweep_queue_size',
                                Math.max(0, tasks.length - completed - active)
                            );
                        }
                    }
                }
                const settled = await Promise.allSettled(
                    Array.from(
                        {length: Math.min(concurrency, batch.length)},
                        () => worker()
                    )
                );
                if (completeBatch) {
                    await completeBatch(results);
                    completed += results.length;
                    this.recorder.setGauge(
                        'alert_sweep_queue_size',
                        Math.max(0, tasks.length - completed)
                    );
                }
                const failed = settled.find(
                    (result) => result.status === 'rejected'
                );
                if (failed?.status === 'rejected') throw failed.reason;
            }
            return {completed, deadlineReached: completed < tasks.length};
        } finally {
            this.recorder.setGauge('alert_sweep_queue_size', 0);
            this.recorder.setGauge('alert_sweep_active', 0);
        }
    }

    // Half the tick budget paces; the other half absorbs slow database work.
    public sweepSpreadMs(): number {
        return Math.floor(
            Math.min(
                tuning.alert.sweepIntervalSec * 1000,
                tuning.alert.sweepMaxDurationMs
            ) / 2
        );
    }

    /** A scheduled tick, paced over the spread window at the size of the last tick. */
    public scheduledSweepTick(
        startedAt: number,
        expectedUnits: number
    ): SweepTick {
        return new SweepTick({
            now: startedAt,
            deadlineMs: startedAt + tuning.alert.sweepMaxDurationMs,
            pace: {windowMs: this.sweepSpreadMs(), expectedUnits}
        });
    }

    /** Whether this tick should do work: leader-owned, enabled, and not overlapping. */
    public shouldRunTick(state: {
        leader: boolean;
        enabled: boolean;
        inProgress: boolean;
    }): boolean {
        return state.leader && state.enabled && !state.inProgress;
    }

    // From the DB, not the engine's event-warmed cache; else a quiet org's
    // deadman rule would never load.
    public async sweepOrgs(): Promise<string[]> {
        const result = await PostgresProvider.callMethod(
            'notifications.fn_alert_sweep_orgs',
            {}
        );
        const rows = (result?.rows ?? []) as SweepOrgRow[];
        return rows.map((r) => r.organization_id);
    }

    private resendDue(
        rule: LoadedAlertRule,
        fingerprintV2: string,
        now: number
    ): boolean {
        const windowSec =
            rule.dedupeWindowSec > 0
                ? rule.dedupeWindowSec
                : RESEND_DEFAULT_SEC;
        const prev = this.lastFire.get(fingerprintV2);
        return prev === undefined || now - prev >= windowSec * 1000;
    }

    private async fireOnce(
        rule: LoadedAlertRule,
        match: MatchResult,
        now: number,
        device: LogicalDeviceHint
    ): Promise<void> {
        const canonical = await canonicalizeAlertMatch(
            rule.organizationId,
            rule.id,
            match,
            device
        );
        if (!this.resendDue(rule, canonical.fingerprintV2, now)) return;
        // Claim the fingerprint BEFORE the await, and give it back if the fire
        // throws. Stamping only afterwards let a transient failure suppress the
        // alert for windowSec, but the sweep runs several devices concurrently and
        // canonicalizeAlertMatch collapses a virtual device onto its source, so two
        // workers can reach the same fingerprint and both find it unclaimed.
        // Claim-then-release keeps the failure path open without that window.
        this.lastFire.set(canonical.fingerprintV2, now);
        try {
            await this.engine.ingestSweepMatch(rule, canonical);
        } catch (error) {
            this.lastFire.delete(canonical.fingerprintV2);
            throw error;
        }
    }

    // The default credential lookup and fire; fire is an arrow so it keeps this.
    private credentialExpiringDeps(): CredentialExpiringDeps {
        return {
            listExpiring: (...args) =>
                this.deviceConnectionCredentials.listExpiringCredentials(
                    ...args
                ),
            fire: (rule, match, now, device) =>
                this.fireOnce(rule, match, now, device)
        };
    }

    // Fires when a reading has not changed for notChangedForSec. The window is
    // measured from when the sweep first saw the value.
    private async evaluateStuck(
        rule: LoadedAlertRule,
        device: LiveDevice,
        now: number
    ): Promise<void> {
        const cfg = readStuckConfig(rule.config);
        if (!cfg) return;
        const value = readNumber(
            device.status as Record<string, unknown>,
            `${cfg.component}.${cfg.field}`
        );
        if (value === null) return;
        const key = ruleFieldKey(
            rule.id,
            String(device.id),
            cfg.component,
            cfg.field
        );
        const prior = this.stuckSamples.get(key);
        if (!prior || prior.value !== value) {
            const cleared = prior !== undefined && prior.value !== value;
            this.stuckSamples.set(key, {value, changedAt: now});
            // Sweep owns the clear; a changed reading resolves the stuck alert.
            if (cleared && rule.autoResolve) {
                await this.engine.resolveFingerprint(
                    rule,
                    synthesizeStuckSensorMiss({
                        ruleId: rule.id,
                        ruleName: rule.name,
                        shellyID: device.shellyID,
                        component: cfg.component,
                        field: cfg.field,
                        notChangedForSec: cfg.notChangedForSec
                    }).fingerprintV2,
                    deviceHint(device)
                );
            }
            return;
        }
        if (!stuckFor(prior.changedAt, now, cfg.notChangedForSec)) return;
        await this.fireOnce(
            rule,
            synthesizeStuckSensorMiss({
                ruleId: rule.id,
                ruleName: rule.name,
                shellyID: device.shellyID,
                component: cfg.component,
                field: cfg.field,
                notChangedForSec: cfg.notChangedForSec
            }),
            now,
            deviceHint(device)
        );
    }

    private async evaluateEnergyConsumption(
        rule: LoadedAlertRule,
        device: LiveDevice,
        now: number,
        preloadedReading?: {consumptionKWh: number; sampleCount: number} | null
    ): Promise<void> {
        const cfg = readEnergyConsumptionConfig(rule.config);
        if (!cfg) return;
        const to = new Date(now);
        const from = new Date(now - cfg.windowSec * 1000);
        const reading =
            preloadedReading === undefined
                ? await readConsumptionWindowKWh(
                      rule.organizationId,
                      device.shellyID,
                      from,
                      to,
                      this.virtualDevicesReads
                  )
                : preloadedReading;
        if (!reading) {
            await this.engine.markEvaluationState(
                rule,
                noDataMatch(rule, device.shellyID, {
                    reason: 'missing_consumption_window',
                    windowSec: cfg.windowSec
                }),
                'no_data',
                false,
                deviceHint(device)
            );
            return;
        }
        if (
            cfg.minSamples !== undefined &&
            reading.sampleCount < cfg.minSamples
        ) {
            await this.engine.markEvaluationState(
                rule,
                noDataMatch(rule, device.shellyID, {
                    reason: 'insufficient_samples',
                    windowSec: cfg.windowSec,
                    sampleCount: reading.sampleCount,
                    minSamples: cfg.minSamples
                }),
                'no_data',
                false,
                deviceHint(device)
            );
            return;
        }
        await this.engine.resolveFingerprint(
            rule,
            noDataMatch(rule, device.shellyID, {}).fingerprintV2,
            deviceHint(device)
        );
        const fp = `rule:${rule.id}:device:${device.shellyID}`;
        const fireMatches = thresholdMatches(
            cfg.operator,
            reading.consumptionKWh,
            cfg.thresholdKWh
        );
        const clearThreshold = cfg.clearThresholdKWh ?? cfg.thresholdKWh;
        const clearStillMatches = thresholdMatches(
            cfg.operator,
            reading.consumptionKWh,
            clearThreshold
        );
        if (!clearStillMatches) {
            if (rule.autoResolve) {
                await this.engine.resolveFingerprint(
                    rule,
                    fp,
                    deviceHint(device)
                );
            }
            return;
        }
        if (!fireMatches) return;
        await this.fireOnce(
            rule,
            synthesizeEnergyConsumptionThreshold({
                ruleId: rule.id,
                ruleName: rule.name,
                shellyID: device.shellyID,
                consumptionKWh: reading.consumptionKWh,
                thresholdKWh: cfg.thresholdKWh,
                operator: cfg.operator,
                windowSec: cfg.windowSec,
                sampleCount: reading.sampleCount
            }),
            now,
            deviceHint(device)
        );
    }

    // Records the reading and measures it against the sample ~windowSec old.
    private recordRate(
        rule: LoadedAlertRule,
        device: LiveDevice,
        cfg: RateConfig,
        value: number,
        now: number
    ): number | null {
        const key = ruleFieldKey(
            rule.id,
            String(device.id),
            cfg.component,
            cfg.field
        );
        const history = [
            ...(this.rateHistory.get(key) ?? []),
            {value, ts: now}
        ].slice(-RATE_HISTORY_MAX);
        this.rateHistory.set(key, history);
        const anchor = sampleAtOrBefore(history, now - cfg.windowSec * 1000);
        if (!anchor) return null;
        return computeRate(anchor, {value, ts: now});
    }

    // Fires when the per-second rate over ~windowSec exceeds deltaValue, either way.
    private async evaluateRate(
        rule: LoadedAlertRule,
        device: LiveDevice,
        now: number
    ): Promise<void> {
        const cfg = readRateConfig(rule.config);
        if (!cfg) return;
        const value = readNumber(
            device.status as Record<string, unknown>,
            `${cfg.component}.${cfg.field}`
        );
        if (value === null) return;
        const rate = this.recordRate(rule, device, cfg, value, now);
        if (rate === null) return;
        const match = synthesizeRateOfChangeMiss({
            ruleId: rule.id,
            ruleName: rule.name,
            shellyID: device.shellyID,
            component: cfg.component,
            field: cfg.field,
            rate,
            deltaValue: cfg.deltaValue,
            windowSec: cfg.windowSec
        });
        // Sweep owns the clear (no event-driven clear); resolve when the rate
        // falls back within delta, else it stays active forever.
        if (Math.abs(rate) < cfg.deltaValue) {
            if (rule.autoResolve) {
                await this.engine.resolveFingerprint(
                    rule,
                    match.fingerprintV2,
                    deviceHint(device)
                );
            }
            return;
        }
        await this.fireOnce(rule, match, now, deviceHint(device));
    }

    // Fires when an online device has stopped reporting. Transport-down is
    // device_offline's job (also for a BLU child hanging off this device), so
    // heartbeat only watches connected-but-silent.
    private async evaluateHeartbeat(
        rule: LoadedAlertRule,
        device: LiveDevice,
        now: number
    ): Promise<void> {
        const configSec = rule.config.expectedIntervalSec;
        if (typeof configSec !== 'number') return;
        if (device.presence !== 'online') return;
        const interval = effectiveInterval(device, configSec);
        const grace = tuning.alert.sweepEvalDelaySec;
        if (!heartbeatMissed(device.lastReportTs, now, interval, grace)) return;
        await this.fireOnce(
            rule,
            synthesizeHeartbeatMiss({
                ruleId: rule.id,
                ruleName: rule.name,
                shellyID: device.shellyID,
                expectedIntervalSec: interval
            }),
            now,
            deviceHint(device)
        );
    }

    private async evaluateRecordIncomplete(
        rule: LoadedAlertRule,
        device: LiveDevice,
        now: number
    ): Promise<void> {
        const config = recordIncompleteConfig(rule.config);
        if (!config) return;
        const fingerprint = `rule:${rule.id}:device:${device.shellyID}`;
        if (!isPastRecordDeadline(new Date(now), config)) {
            if (rule.autoResolve)
                await this.engine.resolveFingerprint(
                    rule,
                    fingerprint,
                    deviceHint(device)
                );
            return;
        }
        const latest = await latestRoleReadingAt(
            rule.organizationId,
            device.shellyID,
            config.roleKey,
            new Date(now),
            this.virtualDevicesReads
        );
        if (readingIsFromLocalToday(latest, new Date(now), config.timeZone)) {
            if (rule.autoResolve)
                await this.engine.resolveFingerprint(
                    rule,
                    fingerprint,
                    deviceHint(device)
                );
            return;
        }
        await this.fireOnce(
            rule,
            recordIncompleteMatch(rule, device, config, latest),
            now,
            deviceHint(device)
        );
    }

    private async evaluateApproachingNewPeak(
        rule: LoadedAlertRule,
        device: LiveDevice,
        now: number
    ): Promise<void> {
        const config = approachingNewPeakConfig(rule.config);
        if (!config) return;
        const comparison = await readDemandPeakComparison(
            rule.organizationId,
            device.id,
            new Date(now),
            config
        );
        const fingerprint = `rule:${rule.id}:device:${device.shellyID}`;
        if (!comparison) {
            await this.engine.markEvaluationState(
                rule,
                noDataMatch(rule, device.shellyID, {
                    reason: 'missing_demand_comparison'
                }),
                'no_data',
                false,
                deviceHint(device)
            );
            return;
        }
        await this.engine.resolveFingerprint(
            rule,
            noDataMatch(rule, device.shellyID, {}).fingerprintV2,
            deviceHint(device)
        );
        const ratio = comparison.currentKw / comparison.baselineKw;
        if (ratio < config.clearRatio) {
            if (rule.autoResolve)
                await this.engine.resolveFingerprint(
                    rule,
                    fingerprint,
                    deviceHint(device)
                );
            return;
        }
        if (ratio < config.warningRatio) return;
        await this.fireOnce(
            rule,
            approachingNewPeakMatch(rule, device, config, comparison),
            now,
            deviceHint(device)
        );
    }

    private async evaluateCostBudgetThreshold(
        rule: LoadedAlertRule,
        device: LiveDevice,
        now: number
    ): Promise<void> {
        const config = costBudgetConfig(rule.config);
        if (!config) return;
        const spend = await readCostBudgetSpend(
            rule.organizationId,
            device,
            new Date(now),
            config
        );
        if (!spend) {
            await this.engine.markEvaluationState(
                rule,
                noDataMatch(rule, device.shellyID, {
                    reason: 'unpriced_or_incomplete_energy_cost',
                    costBasis: 'recorded_import_energy_charge'
                }),
                'no_data',
                false,
                deviceHint(device)
            );
            return;
        }
        await this.engine.resolveFingerprint(
            rule,
            noDataMatch(rule, device.shellyID, {}).fingerprintV2,
            deviceHint(device)
        );

        for (const threshold of crossedCostBudgetThresholds(
            spend.actualCost,
            config
        )) {
            const claim = {
                organizationId: rule.organizationId,
                ruleId: rule.id,
                periodStart: spend.period.from,
                thresholdBps: threshold.thresholdBps
            };
            const claimed = await claimCostBudgetThreshold({
                ...claim,
                actualCost: spend.actualCost,
                budgetAmount: config.budgetAmount,
                currency: spend.currency
            });
            if (!claimed) continue;
            try {
                await this.fireOnce(
                    rule,
                    costBudgetThresholdMatch(
                        rule,
                        device,
                        config,
                        spend,
                        threshold
                    ),
                    now,
                    deviceHint(device)
                );
            } catch (error) {
                await releaseCostBudgetThresholdClaim(claim);
                throw error;
            }
        }
    }

    private async evaluateRule(
        rule: LoadedAlertRule,
        device: LiveDevice,
        now: number
    ): Promise<void> {
        if (rule.kind === 'stuck_sensor')
            return this.evaluateStuck(rule, device, now);
        if (rule.kind === 'rate_of_change')
            return this.evaluateRate(rule, device, now);
        if (rule.kind === 'heartbeat')
            return this.evaluateHeartbeat(rule, device, now);
        if (rule.kind === 'energy_consumption_threshold') {
            return this.evaluateEnergyConsumption(rule, device, now);
        }
        if (rule.kind === 'cost_budget_threshold') {
            return this.evaluateCostBudgetThreshold(rule, device, now);
        }
        if (rule.kind === 'record_incomplete') {
            return this.evaluateRecordIncomplete(rule, device, now);
        }
        if (rule.kind === 'approaching_new_peak') {
            return this.evaluateApproachingNewPeak(rule, device, now);
        }
    }

    private reachabilityOf(
        device: Pick<ReachabilityInput, 'row' | 'live' | 'bluetooth'>,
        offlineForSec: number | null,
        now: number
    ) {
        return deviceReachability({
            ...device,
            collector: this.devicesRegistry,
            virtualDevicesReads: this.virtualDevicesReads,
            devicesReads: this.devicesReads,
            offlineForSec,
            now
        });
    }

    private async skipUnchanged(
        sweep: OfflineSweep,
        hint: LogicalDeviceHint,
        states: readonly string[]
    ): Promise<boolean> {
        if (!sweep.changeOnly) return false;
        const {rule} = sweep;
        const fingerprint = await storedOfflineFingerprint(rule, hint);
        const known = await this.openAlertSet.lookupOpenAlert(
            {organizationId: rule.organizationId, ruleId: rule.id},
            fingerprint
        );
        if (known.kind !== 'open' || !states.includes(known.state))
            return false;
        this.recorder.incrementCounter('alert_fire_unchanged_skipped');
        return true;
    }

    private async evaluateDeviceOffline(
        sweep: OfflineSweep,
        row: StoredPresenceRow
    ): Promise<OfflineVerdict> {
        const {rule, organizationId} = sweep;
        const shellyID = row.external_id;
        const hint = presenceHint(row);
        const live = this.devicesRegistry.getDevice(shellyID);
        const name = row.name ?? (live?.info?.name as string | undefined);
        const match = offlineMatch(rule, shellyID, name);
        const offlineForSec = offlineForSecOf(rule);
        const now = sweep.tick.now();
        const reach = this.reachabilityOf(
            {row, live, bluetooth: sweep.bluetooth.get(shellyID)},
            offlineForSec,
            now
        );

        if (reach.state === 'online') {
            if (!rule.autoResolve) return {};
            return {
                beforeCleanup: await sweep.cleanup.prepare(
                    match().fingerprintV2,
                    hint
                )
            };
        }

        const subject = await this.subjects.resolveSubjectForEvent(
            {kind: 'device_offline', organizationId, shellyID, device: live},
            PostgresProvider.callMethod,
            [rule.scope]
        );
        if (!matchesScope(rule.scope, subject)) return {};

        if (reach.state === 'unknown') {
            if (await this.skipUnchanged(sweep, hint, ['no_data'])) return {};
            const context = {reason: reach.reason, source: 'presence_store'};
            return {
                write: async () => {
                    await this.engine.markEvaluationState(
                        rule,
                        match(context),
                        'no_data',
                        false,
                        hint
                    );
                    this.recorder.incrementCounter(
                        'alert_offline_no_last_seen'
                    );
                }
            };
        }

        const offlineSince = new Date(reach.lastSeenMs).toISOString();
        if (reach.state === 'silent') {
            // A lost timer only delays the fire: the sweep fires once the quiet time ends.
            if (await this.skipUnchanged(sweep, hint, ['pending'])) return {};
            const {dueAtMs} = reach;
            const context = {
                offlineForSec: offlineForSec ?? undefined,
                offlineSince,
                pendingReason: reach.reason,
                // remainingSec is not stored: it is stale the moment it is
                // written. rulePreview.ts recomputes it at request time.
                source: 'presence_store'
            };
            return {
                write: async () => {
                    await this.engine.markEvaluationState(
                        rule,
                        match(context),
                        'pending',
                        false,
                        hint
                    );
                    await this.outboxWorker.enqueueOfflineFire(
                        {organizationId, ruleId: rule.id, deviceId: row.id},
                        new Date(dueAtMs)
                    );
                    this.recorder.incrementCounter(
                        'alert_offline_pending_scheduled'
                    );
                }
            };
        }

        // A rule with a cooldown repeats its notice through the re-fire, which fireOnce sends once per resend window.
        const skip =
            rule.cooldownSec > 0
                ? !this.resendDue(
                      rule,
                      await storedOfflineFingerprint(rule, hint),
                      now
                  )
                : await this.skipUnchanged(
                      sweep,
                      hint,
                      ALERT_STATES_ALREADY_FIRING
                  );
        if (skip) return {};
        const context = {
            offlineForSec: offlineForSec ?? undefined,
            offlineSince,
            reason: reach.reason,
            source: 'presence_store'
        };
        return {write: () => this.fireOnce(rule, match(context), now, hint)};
    }

    // Judges one device and writes its state; given `toWrite`, a device that needs a write is listed there instead.
    private async sweepOfflineRow(
        sweep: OfflineSweep,
        row: StoredPresenceRow,
        toWrite?: string[]
    ): Promise<PreparedSweepCleanup | undefined> {
        try {
            const verdict = await this.evaluateDeviceOffline(sweep, row);
            if (verdict.write && toWrite) {
                toWrite.push(row.external_id);
                return undefined;
            }
            await verdict.write?.();
            const device = presenceHint(row);
            const prepared = await sweep.cleanup.prepare(
                evaluationErrorMatch(sweep.rule, row.external_id, '')
                    .fingerprintV2,
                device
            );
            return {prepared, beforeCleanup: verdict.beforeCleanup, device};
        } catch (err) {
            await this.markOfflineEvaluationError(sweep, row, err);
            return undefined;
        }
    }

    // A batch-level query failed before any device could be evaluated: mark every device errored without aborting the tick.
    private markBatchQueryFailure(
        rule: LoadedAlertRule,
        devices: readonly LiveDevice[],
        err: unknown,
        tick: SweepTick
    ): Promise<BoundedSweepResult> {
        return this.runBoundedSweep(
            devices,
            async (device) => {
                await this.engine.markEvaluationState(
                    rule,
                    evaluationErrorMatch(rule, device.shellyID, err),
                    'evaluation_error',
                    false,
                    deviceHint(device)
                );
                this.recorder.incrementCounter('alert_sweep_evaluation_errors');
            },
            sweepOptions(tick)
        );
    }

    private async evaluateEnergyConsumptionBatch(
        rule: LoadedAlertRule,
        devices: readonly LiveDevice[],
        tick: SweepTick,
        cleanup: SweepAlertResolver
    ): Promise<BoundedSweepResult> {
        const cfg = readEnergyConsumptionConfig(rule.config);
        if (!cfg) return {completed: 0, deadlineReached: false};
        const now = tick.now();
        const to = new Date(now);
        const from = new Date(now - cfg.windowSec * 1000);
        let readings: Map<
            string,
            {consumptionKWh: number; sampleCount: number}
        >;
        try {
            readings = await readConsumptionWindowsKWh(
                rule.organizationId,
                devices.map((d) => d.shellyID),
                from,
                to,
                this.virtualDevicesReads
            );
        } catch (err) {
            // Isolate a batch-query failure so it doesn't abort the whole tick.
            return this.markBatchQueryFailure(rule, devices, err, tick);
        }
        return this.runBoundedSweep(
            devices,
            (device) =>
                this.evaluatePreparedDevice(rule, device, cleanup, async () => {
                    await this.evaluateEnergyConsumption(
                        rule,
                        device,
                        now,
                        readings.get(device.shellyID) ?? null
                    );
                    return undefined;
                }),
            sweepOptions(tick),
            (results) =>
                this.completePreparedSweepResolutions(rule, cleanup, results)
        );
    }

    public async evaluateCredentialExpiringBatch(
        rule: LoadedAlertRule,
        devices: readonly LiveDevice[],
        tick: SweepTick,
        cleanup: SweepAlertResolver,
        deps: CredentialExpiringDeps = this.credentialExpiringDeps()
    ): Promise<BoundedSweepResult> {
        // No device in scope, so the credential query would answer nobody.
        if (devices.length === 0) return {completed: 0, deadlineReached: false};
        const withinDays =
            typeof rule.config.daysBefore === 'number'
                ? rule.config.daysBefore
                : EXPIRING_DEFAULT_DAYS;
        let expiring: Map<string, string>;
        try {
            expiring = await loadExpiringByExternalId(
                rule.organizationId,
                withinDays,
                deps
            );
        } catch (err) {
            // Isolate a batch-query failure so it doesn't abort the whole tick.
            return this.markBatchQueryFailure(rule, devices, err, tick);
        }
        const now = tick.now();
        return this.runBoundedSweep(
            devices,
            (device) =>
                this.evaluatePreparedDevice(rule, device, cleanup, async () => {
                    const endsAt = expiring.get(device.shellyID);
                    if (endsAt) {
                        await deps.fire(
                            rule,
                            synthesizeCredentialExpiring({
                                ruleId: rule.id,
                                ruleName: rule.name,
                                shellyID: device.shellyID,
                                deviceName: device.info?.name ?? undefined,
                                endsAt,
                                daysLeft: daysUntil(endsAt, now)
                            }),
                            now,
                            deviceHint(device)
                        );
                        return undefined;
                    }
                    // Batched with the evaluation-error clear below: one DB
                    // read/write per tick instead of one per device.
                    return credentialExpiringFingerprint(
                        rule.id,
                        device.shellyID
                    );
                }),
            sweepOptions(tick),
            (results) =>
                this.completePreparedSweepResolutions(rule, cleanup, results)
        );
    }

    // The name reads each device document, so only the devices to write are read again with names and judged afresh.
    private async sweepDeviceOffline(
        sweep: OfflineSweep,
        presence: readonly StoredPresenceRow[]
    ): Promise<BoundedSweepResult> {
        const {rule, cleanup, tick} = sweep;
        const complete = (
            results: readonly (PreparedSweepCleanup | undefined)[]
        ) => this.completePreparedSweepResolutions(rule, cleanup, results);
        const toWrite: string[] = [];
        const judged = await this.runBoundedSweep(
            presence,
            async (row) => {
                try {
                    return await this.sweepOfflineRow(sweep, row, toWrite);
                } finally {
                    this.recorder.incrementCounter('alert_sweep_evaluated');
                }
            },
            sweepOptions(tick),
            complete
        );
        if (toWrite.length === 0) return judged;
        const named = await storedDevicePresence(
            rule.organizationId,
            PostgresProvider,
            toWrite
        );
        tick.noteRowsRead(named.length);
        // Written even past the deadline: rows go in the same order every tick, so a dropped write would drop again.
        const written = await this.runBoundedSweep(
            named,
            (row) => this.sweepOfflineRow(sweep, row),
            {...sweepOptions(tick), deadlineMs: Number.POSITIVE_INFINITY},
            complete
        );
        return {
            completed: judged.completed,
            deadlineReached: judged.deadlineReached || written.deadlineReached
        };
    }

    // One tick: evaluate every enabled time/absence rule against its scoped,
    // capable devices. Without a tick, `now` is the fixed evaluation time.
    public async runSweepForRules(
        organizationId: string,
        now: number,
        ruleIds?: readonly number[],
        tick = new SweepTick({
            now,
            deadlineMs: now + tuning.alert.sweepMaxDurationMs
        })
    ): Promise<void> {
        const only = ruleIds ? new Set(ruleIds) : null;
        const rules = (await this.engine.sweepRulesFor(organizationId)).filter(
            (r) => TICK_KINDS.has(r.kind) && (!only || only.has(r.id))
        );
        if (rules.length === 0) return;

        const devices = this.devicesRegistry
            .getAll()
            .filter(
                (d) =>
                    this.devicesEvents.getDeviceOrg(d.shellyID) ===
                    organizationId
            );
        const needsStoredPresence = rules.some(
            (r) => r.kind === 'device_offline' || r.kind === 'heartbeat'
        );
        const storedPresence = needsStoredPresence
            ? await storedDevicePresence(
                  organizationId,
                  PostgresProvider,
                  undefined,
                  {
                      withName: false
                  }
              )
            : [];
        const bluetooth = rules.some((r) => r.kind === 'device_offline')
            ? await bluetoothDevicesForPresence(
                  organizationId,
                  storedPresence,
                  this.virtualDevicesReads
              )
            : new Map<string, BluetoothDeviceDto>();
        tick.noteRowsRead(storedPresence.length + bluetooth.size);
        const promoted = rules.some((rule) => rule.kind !== 'device_offline')
            ? await addStoredSubjects(
                  organizationId,
                  devices,
                  storedPresence,
                  tick,
                  this.devicesRegistry,
                  this.virtualDevicesReads
              )
            : new Map<string, Set<string>>();

        for (const rule of orderRulesByLastAttempt(
            rules,
            this.lastRuleAttemptedAt
        )) {
            const previousCompletion = this.lastRuleCompletedAt.get(rule.id);
            this.recorder.setLabeledGauge(
                'alert_rule_evaluation_wait_seconds',
                {rule_id: String(rule.id)},
                previousCompletion === undefined
                    ? 0
                    : Math.max(0, (tick.now() - previousCompletion) / 1000)
            );
            if (tick.expired()) {
                this.recorder.incrementCounter('alert_sweep_budget_exhausted');
                break;
            }
            this.lastRuleAttemptedAt.set(rule.id, Date.now());
            const cleanup = this.engine.createSweepAlertResolver(rule, {
                deferReads: true
            });
            try {
                if (rule.kind === 'device_offline') {
                    const outcome = await this.sweepDeviceOffline(
                        {
                            rule,
                            organizationId,
                            bluetooth,
                            cleanup,
                            tick,
                            changeOnly: ruleIds === undefined
                        },
                        storedPresence
                    );
                    if (outcome.deadlineReached) {
                        this.recorder.incrementCounter(
                            'alert_sweep_budget_exhausted'
                        );
                        break;
                    }
                    this.lastRuleCompletedAt.set(rule.id, Date.now());
                    continue;
                }
                // Batch kinds: eligibility first, then one query for the rule.
                if (
                    rule.kind === 'energy_consumption_threshold' ||
                    rule.kind === 'credential_expiring'
                ) {
                    const {eligibleDevices, outcome} =
                        await this.eligibleBatchDevices(
                            rule,
                            devices,
                            organizationId,
                            cleanup,
                            tick
                        );
                    if (outcome.deadlineReached) {
                        this.recorder.incrementCounter(
                            'alert_sweep_budget_exhausted'
                        );
                        break;
                    }
                    const evaluation =
                        rule.kind === 'energy_consumption_threshold'
                            ? await this.evaluateEnergyConsumptionBatch(
                                  rule,
                                  eligibleDevices,
                                  tick,
                                  cleanup
                              )
                            : await this.evaluateCredentialExpiringBatch(
                                  rule,
                                  eligibleDevices,
                                  tick,
                                  cleanup
                              );
                    if (evaluation.deadlineReached) {
                        this.recorder.incrementCounter(
                            'alert_sweep_budget_exhausted'
                        );
                        break;
                    }
                    this.lastRuleCompletedAt.set(rule.id, Date.now());
                    continue;
                }
                const ruleDevices =
                    rule.kind === 'cost_budget_threshold'
                        ? (() => {
                              const selected = selectCostBudgetTargetDevice(
                                  rule.scope,
                                  devices
                              );
                              if (selected === null) {
                                  this.logger.error(
                                      'cost budget rule %s has invalid non-device scope; refusing evaluation',
                                      rule.id
                                  );
                                  this.recorder.incrementCounter(
                                      'alert_sweep_evaluation_errors'
                                  );
                                  return [];
                              }
                              return selected;
                          })()
                        : devices;
                const outcome = await this.runBoundedSweep(
                    ruleDevices,
                    async (device) => {
                        let evaluated = false;
                        try {
                            if (readingPromotedAway(rule, device, promoted))
                                return;
                            if (
                                !(await this.eligible(
                                    rule,
                                    device,
                                    organizationId
                                ))
                            )
                                return;
                            evaluated = true;
                            await this.evaluateRule(rule, device, tick.now());
                            const prepared = await cleanup.prepare(
                                evaluationErrorMatch(rule, device.shellyID, '')
                                    .fingerprintV2,
                                deviceHint(device)
                            );
                            return {
                                prepared,
                                device: deviceHint(device)
                            } satisfies PreparedSweepCleanup;
                        } catch (err) {
                            evaluated = true;
                            cleanup.assertActive();
                            await this.engine.markEvaluationState(
                                rule,
                                evaluationErrorMatch(
                                    rule,
                                    device.shellyID,
                                    err
                                ),
                                'evaluation_error',
                                false,
                                deviceHint(device)
                            );
                            this.recorder.incrementCounter(
                                'alert_sweep_evaluation_errors'
                            );
                        } finally {
                            if (evaluated)
                                this.recorder.incrementCounter(
                                    'alert_sweep_evaluated'
                                );
                        }
                        return undefined;
                    },
                    sweepOptions(tick),
                    (results) =>
                        this.completePreparedSweepResolutions(
                            rule,
                            cleanup,
                            results
                        )
                );
                if (outcome.deadlineReached) {
                    this.recorder.incrementCounter(
                        'alert_sweep_budget_exhausted'
                    );
                    break;
                }
                this.lastRuleCompletedAt.set(rule.id, Date.now());
            } finally {
                cleanup.close();
            }
        }
    }

    public async runSweepTick(
        now: number,
        tick = new SweepTick({
            now,
            deadlineMs: Date.now() + tuning.alert.sweepMaxDurationMs
        })
    ): Promise<void> {
        const startedAt = Date.now();
        const {calls} = await countDbCalls(() =>
            runAsDbWorkload('alert', () => this.sweepEveryOrg(tick))
        );
        this.recorder.setGauge(
            'alert_sweep_duration_seconds',
            (Date.now() - startedAt) / 1000
        );
        this.recorder.setGauge('alert_sweep_db_calls', calls);
        this.recorder.setGauge('alert_sweep_rows_read', tick.rowsRead);
        this.recorder.setGauge('alert_sweep_units', tick.pacer.admittedUnits);
        this.recorder.setGauge(
            'alert_sweep_pace_wait_seconds',
            tick.pacer.waitedMs / 1000
        );
        this.recorder.incrementCounter('alert_sweep_ticks');
    }

    private async sweepEveryOrg(tick: SweepTick): Promise<void> {
        const plan = this.orgRotation.plan(await this.sweepOrgs());
        let started = 0;
        for (const organizationId of plan) {
            if (tick.expired()) {
                this.recorder.incrementCounter('alert_sweep_budget_exhausted');
                break;
            }
            started++;
            await this.sweepOrg(organizationId, tick);
        }
        this.orgRotation.settle(plan, started);
        this.recorder.setGauge(
            'alert_sweep_orgs_not_reached',
            plan.length - started
        );
    }

    // A rule edit during a paced tick fails one org; the others still run.
    private async sweepOrg(
        organizationId: string,
        tick: SweepTick
    ): Promise<void> {
        await runInTenantScope(organizationId, async () => {
            try {
                await this.runSweepForRules(
                    organizationId,
                    tick.now(),
                    undefined,
                    tick
                );
            } catch (err) {
                this.recorder.incrementCounter('alert_sweep_org_failures');
                this.logger.error(
                    'alert sweep failed for org %s: %s',
                    organizationId,
                    String(err)
                );
                logTenantEvent(
                    this.logger,
                    'error',
                    organizationId,
                    'alert_sweep_failed',
                    err
                );
            }
        });
    }
}
