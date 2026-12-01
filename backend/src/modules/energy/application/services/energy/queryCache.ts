// One run per identical in-flight call; finished, settled windows kept in Redis for every process.

import {Injectable} from '@nestjs/common';
import {readAppVersion} from '@platform/config/services/configAppVersion.service';
import {tuning} from '@platform/config/tuning';
import {incrementLabeledCounter} from '@platform/observability/Observability';
import {kv} from '@platform/redis/services/redisServices.service';
import {IntervalSampler} from '@platform/shared/services/intervalSampler';
import {getLogger} from '@platform/shared/services/logging/logger';
import {SingleFlight} from '@platform/shared/services/singleFlight';
import {TimeoutError, withTimeout} from '@platform/shared/services/withTimeout';
import {stableHash} from '@platform/shared/utils/stableJson';

import {
    boundRedis,
    closedBeforeMs,
    EnergyRevision,
    readDbRevision,
    readEnergyRevision
} from '../energyRevision';

import type {EnergyQueryResponse} from '@contracts/energy';
import type {
    EnergyCacheSkip,
    KeepableWindow
} from '../../types/energyQueryCache.types';

// About 60 KiB at most; larger answers stay out, the same Redis holds the ingest streams.
const MAX_KEPT_ROWS = 300;
// About five times the settle read measured for a seven-day window; past it the answer is computed.
const SETTLE_BOUND_MS = 2_000;
// One warning per failure kind a minute; fm_energy_query_cache_total keeps the full rate.
const WARN_EVERY_MS = 60_000;

interface SharedEnergyQuery {
    /** The reader behind the answer; calls on different readers never share. */
    reader: object;
    /** Every value that shapes the answer, the caller's authorized devices included. */
    identity: Record<string, unknown>;
    /** The window to keep for every process, or why it is not kept. */
    keep: KeepableWindow | EnergyCacheSkip;
}

type Lookup = {answer: EnergyQueryResponse} | {entryKey: string};

export function countSkipped(reason: EnergyCacheSkip): void {
    incrementLabeledCounter('energy_query_cache_total', {
        outcome: 'skipped',
        reason
    });
}

// Redis only; the caller's scope was resolved and checked before it, which can read the database.
async function lookUp(
    key: string,
    organizationId: string,
    appVersion: string
): Promise<Lookup | null> {
    // Revisions before the answer is read: a write after this replaces one, so what is kept under them is never read.
    const [revision, dbRevision] = await Promise.all([
        readEnergyRevision(organizationId),
        readDbRevision()
    ]);
    const hash = stableHash(
        {key, revision, dbRevision, version: appVersion},
        64
    );
    const entryKey = `${tuning.redis.keyPrefix}:v1:energy-query:${hash}`;
    const kept = await boundRedis(() => kv.get(entryKey));
    if (kept === null) return {entryKey};
    count('hit');
    return {answer: JSON.parse(kept)};
}

function count(outcome: string): void {
    incrementLabeledCounter('energy_query_cache_total', {
        outcome
    });
}

/** What QueryCache offers its takers. */
interface QueryCacheContract extends Pick<QueryCache, 'shareEnergyAnswer'> {}

@Injectable()
export class QueryCache implements QueryCacheContract {
    private static readonly warnings = {
        timeout: new IntervalSampler(() => WARN_EVERY_MS),
        error: new IntervalSampler(() => WARN_EVERY_MS)
    };

    private readonly logger = getLogger('energy-query-cache');
    // Read once, as at load before: a new version never reads an answer kept by an older one.
    private readonly appVersion = readAppVersion();

    private readonly flights = new WeakMap<
        object,
        SingleFlight<string, EnergyQueryResponse>
    >();

    public constructor(private readonly energyRevision: EnergyRevision) {}

    shareEnergyAnswer(
        query: SharedEnergyQuery,
        run: () => Promise<EnergyQueryResponse>
    ): Promise<EnergyQueryResponse> {
        const key = stableHash(query.identity, 64);
        const keep = query.keep;
        return this.flightOf(query.reader).run(key, () => {
            if (typeof keep === 'string') return QueryCache.skipped(keep, run);
            const skip = this.unkeptReason(keep);
            return skip === null
                ? this.keptAnswer(key, keep, run)
                : QueryCache.skipped(skip, run);
        });
    }

    // shortcut: a retention chunk drop and a write straight into a chunk table replace no revision, so they show after the TTL; cover them if either becomes a normal path.
    private unkeptReason(keep: KeepableWindow): EnergyCacheSkip | null {
        if (tuning.energy.queryCacheTtlSec <= 0) return 'ttl_off';
        if (!this.energyRevision.energyRevisionsTracked()) return 'untracked';
        if (keep.to.getTime() > closedBeforeMs(Date.now()))
            return 'open_window';
        return null;
    }

    private flightOf(
        reader: object
    ): SingleFlight<string, EnergyQueryResponse> {
        const existing = this.flights.get(reader);
        if (existing) return existing;
        const flight = new SingleFlight<string, EnergyQueryResponse>(
            'energy-query'
        );
        this.flights.set(reader, flight);
        return flight;
    }

    private async keptAnswer(
        key: string,
        keep: KeepableWindow,
        run: () => Promise<EnergyQueryResponse>
    ): Promise<EnergyQueryResponse> {
        const found = await this.guarded(() =>
            lookUp(key, keep.organizationId, this.appVersion)
        );
        if (!found) return run();
        if ('answer' in found) return found.answer;
        // Before the answer's reads: queued work that finishes later replaces no revision.
        const settled = await this.guarded(() =>
            withTimeout(
                () => keep.settled(),
                SETTLE_BOUND_MS,
                'energy-query settle'
            )
        );
        if (settled === false) count('unsettled');
        if (!settled) return run();
        const answer = await run();
        await this.guarded(() => QueryCache.keepAnswer(found.entryKey, answer));
        return answer;
    }

    // The store only saves work: when Redis or the settle read fails or stalls, the answer is computed.
    private async guarded<T>(work: () => Promise<T>): Promise<T | null> {
        try {
            return await work();
        } catch (error) {
            const kind = error instanceof TimeoutError ? 'timeout' : 'error';
            count(kind);
            const failures = QueryCache.warnings[kind].sample();
            if (failures !== null) {
                this.logger.warn(
                    'kept energy answer unavailable (%d %s since the last warning): %s',
                    failures,
                    kind,
                    error instanceof Error ? error.message : String(error)
                );
            }
            return null;
        }
    }

    private static skipped(
        reason: EnergyCacheSkip,
        run: () => Promise<EnergyQueryResponse>
    ): Promise<EnergyQueryResponse> {
        countSkipped(reason);
        return run();
    }

    private static async keepAnswer(
        entryKey: string,
        answer: EnergyQueryResponse
    ): Promise<void> {
        // A gap can close without any revision change, so an answer with one would go stale.
        if (answer.incompleteRangeCount > 0) {
            count('not_kept');
            return;
        }
        if (answer.items.length > MAX_KEPT_ROWS) {
            count('too_large');
            return;
        }
        await boundRedis(() =>
            kv.set(
                entryKey,
                JSON.stringify(answer),
                tuning.energy.queryCacheTtlSec
            )
        );
        count('stored');
    }
}
