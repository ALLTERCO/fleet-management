// A writer that changes a closed bucket replaces its organization's revision; a write outside the app replaces the database one. Answers kept under an old revision are never read.

import {randomUUID} from 'node:crypto';

import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {kv} from '@platform/redis/services/redisServices.service';
import {IntervalSampler} from '@platform/shared/services/intervalSampler';
import {getLogger} from '@platform/shared/services/logging/logger';
import {TimeoutError, withTimeout} from '@platform/shared/services/withTimeout';

import {organizationIds, SLOT_MS} from '../utils/energyRevision.util';

import type {RevisionDbCaller} from '../types/energyRevision.types';

// The Redis client has no command timeout by default; a stalled Redis must not hold a query or a write.
const REDIS_BOUND_MS = 250;
// The lookup runs on the EM write path after commit; a slow one skips the replace, so kept answers may lag by the cache TTL.
const LOOKUP_BOUND_MS = 1_000;
// One warning per failure kind a minute; best_effort_failed_total keeps the full rate.
const WARN_EVERY_MS = 60_000;

/** The channel the database announces every write outside the app on. */
export const ENERGY_REVISION_CHANNEL = 'fm_energy_revision';

// shortcut: writer and reader clocks must agree to well under a second at a slot edge; add a margin if hosts drift.
export function closedBeforeMs(nowMs: number): number {
    const edge = nowMs - tuning.energy.rollupCloseGraceMs;
    return edge - (edge % SLOT_MS);
}

export function boundRedis<T>(work: () => Promise<T>): Promise<T> {
    return withTimeout(() => work(), REDIS_BOUND_MS, 'energy-revision redis');
}

const ORGANIZATION_ID = /^[0-9A-Za-z_-]{1,64}$/;

function revisionKey(organizationId: string): string {
    return `${tuning.redis.keyPrefix}:v1:energy-revision:${organizationId}`;
}

function dbRevisionKey(): string {
    return `${tuning.redis.keyPrefix}:v1:energy-db-revision`;
}

export function readEnergyRevision(organizationId: string): Promise<string> {
    return boundRedis(() => currentRevision(revisionKey(organizationId)));
}

export function readDbRevision(): Promise<string> {
    return boundRedis(() => currentRevision(dbRevisionKey()));
}

async function currentRevision(key: string): Promise<string> {
    const current = await kv.get(key);
    if (current) return current;
    // A lost revision comes back as a new value, never as one an old answer was kept under.
    const created = randomUUID();
    if (await kv.setIfAbsent(key, created)) return created;
    return (await kv.get(key)) ?? created;
}

/** What EnergyRevision offers its takers. */
interface EnergyRevisionContract
    extends Pick<
        EnergyRevision,
        | 'trackEnergyRevisions'
        | 'energyRevisionsTracked'
        | 'bumpEnergyRevisions'
        | 'noteEnergyRevisionMessage'
        | 'replaceDbRevision'
        | 'noteEnergyRows'
    > {}

@Injectable()
export class EnergyRevision implements EnergyRevisionContract {
    private static readonly warnings = {
        timeout: new IntervalSampler(() => WARN_EVERY_MS),
        error: new IntervalSampler(() => WARN_EVERY_MS)
    };

    private readonly logger = getLogger('energy-revision');

    private callDb: RevisionDbCaller | undefined;

    public constructor(private readonly recorder: ObservabilityRecorder) {}

    /** Called at boot once Redis is real; until then no answer is kept. */
    trackEnergyRevisions(caller: RevisionDbCaller): void {
        this.callDb = caller;
    }

    energyRevisionsTracked(): boolean {
        return this.callDb !== undefined;
    }

    // The write before it has committed, so a failure is reported, not thrown.
    private async settle(work: () => Promise<void>): Promise<void> {
        try {
            await work();
        } catch (error) {
            this.recorder.incrementLabeledCounter('best_effort_failed_total', {
                label: 'energy-revision'
            });
            const kind = error instanceof TimeoutError ? 'timeout' : 'error';
            const failures = EnergyRevision.warnings[kind].sample();
            if (failures === null) return;
            this.logger.warn(
                'energy revision not replaced (%d %s since the last warning); kept answers can stay until their TTL: %s',
                failures,
                kind,
                error instanceof Error ? error.message : String(error)
            );
        }
    }

    bumpEnergyRevisions(organizationIds: readonly string[]): Promise<void> {
        return this.settle(() =>
            EnergyRevision.replaceEnergyRevisions(organizationIds)
        );
    }

    /** An ENERGY_REVISION_CHANNEL message: an organization's gap changed, or (empty) a write outside the app. */
    noteEnergyRevisionMessage(payload: string): Promise<void> {
        // A payload that is not an organization id becomes a global bump, never a Redis key.
        return ORGANIZATION_ID.test(payload)
            ? this.bumpEnergyRevisions([payload])
            : this.replaceDbRevision();
    }

    /** On each listener connect too: messages sent while no session listened are lost, the per-organization ones included. */
    replaceDbRevision(): Promise<void> {
        // While no process listens, a write outside the app shows only once the kept answers' TTL ends.
        return this.settle(() =>
            boundRedis(() => kv.set(dbRevisionKey(), randomUUID()))
        );
    }

    /** After a raw write: replace the revisions of the devices that got rows in closed buckets. */
    async noteEnergyRows(
        devices: readonly number[],
        tsSec: readonly number[]
    ): Promise<void> {
        const caller = this.callDb;
        if (!caller) return;
        const closedSec = closedBeforeMs(Date.now()) / 1000;
        const touched = [
            ...new Set(devices.filter((_, row) => tsSec[row] < closedSec))
        ];
        if (touched.length === 0) return;
        await this.settle(async () => {
            const result = await withTimeout(
                () =>
                    caller('device.fn_list_device_organizations', {
                        p_ids: touched
                    }),
                LOOKUP_BOUND_MS,
                'energy-revision organizations'
            );
            await EnergyRevision.replaceEnergyRevisions(
                organizationIds(result)
            );
        });
    }

    private static async replaceEnergyRevisions(
        organizationIds: readonly string[]
    ): Promise<void> {
        await boundRedis(() =>
            Promise.all(
                [...new Set(organizationIds)].map((id) =>
                    kv.set(revisionKey(id), randomUUID())
                )
            )
        );
    }
}
