import {Injectable} from '@nestjs/common';

import {getLogger} from '../../shared/services/logging/logger';
import * as Observability from '../Observability';
import {
    collectCredentialExpiry,
    collectDbQueryStats,
    collectDbSize,
    collectFleetComposition,
    collectSchemaVersion,
    collectTableChurn,
    collectTableSizes,
    collectWalStats,
    type DbQuery
} from '../utils/observabilityDbStatsCollectors.util';

export interface DbStatsOptions {
    intervalMs: number;
    expensiveIntervalMs: number;
    topN: number;
    topModels: number;
}

/** What ObservabilityDbStats offers its takers. */
export interface ObservabilityDbStatsContract
    extends Pick<ObservabilityDbStats, 'collect' | 'start' | 'stop'> {}

/** Runs the database telemetry collectors on two timers, one batch at a time. */
@Injectable()
export class ObservabilityDbStats implements ObservabilityDbStatsContract {
    private readonly logger = getLogger('dbStats');
    private cheapTimer: NodeJS.Timeout | undefined;
    private expensiveTimer: NodeJS.Timeout | undefined;
    private collectorsInFlight = false;
    private readonly warnedCollectors = new Set<string>();

    async collect(
        query: DbQuery,
        opts: DbStatsOptions,
        tier: 'all' | 'cheap' | 'expensive'
    ): Promise<void> {
        if (Observability.getLevel() < 2) return;
        if (this.collectorsInFlight) {
            Observability.incrementCounter(
                'db_stats_collection_overlap_skipped'
            );
            return;
        }
        this.collectorsInFlight = true;
        try {
            for (const [name, collect] of this.collectorsFor(
                query,
                opts,
                tier
            )) {
                await this.runCollector(name, collect);
            }
        } finally {
            this.collectorsInFlight = false;
        }
    }

    private collectorsFor(
        query: DbQuery,
        opts: DbStatsOptions,
        tier: 'all' | 'cheap' | 'expensive'
    ): ReadonlyArray<readonly [string, () => Promise<void>]> {
        const expensive: ReadonlyArray<readonly [string, () => Promise<void>]> =
            [
                ['size', () => collectDbSize(query)],
                [
                    'composition',
                    () => collectFleetComposition(query, opts.topModels)
                ],
                ['tables', () => collectTableSizes(query, opts.topN)],
                ['churn', () => collectTableChurn(query, opts.topN)],
                ['credentials', () => collectCredentialExpiry(query)],
                ['schema', () => collectSchemaVersion(query)]
            ];
        const cheap: ReadonlyArray<readonly [string, () => Promise<void>]> = [
            ['wal', () => collectWalStats(query)],
            ['queries', () => collectDbQueryStats(query, opts.topN)]
        ];
        if (tier === 'all') return [...cheap, ...expensive];
        return tier === 'cheap' ? cheap : expensive;
    }

    private async runCollector(
        name: string,
        collect: () => Promise<void>
    ): Promise<void> {
        const startedAt = performance.now();
        const labels = {collector: `db_${name}`};
        try {
            await collect();
            Observability.setLabeledGauge(
                'observability_collector_last_success_timestamp_seconds',
                labels,
                Math.floor(Date.now() / 1000)
            );
        } catch (err) {
            Observability.incrementLabeledCounter(
                'observability_collector_failures_total',
                labels
            );
            if (!this.warnedCollectors.has(name)) {
                this.warnedCollectors.add(name);
                this.logger.warn(
                    '%s collector unavailable: %s',
                    name,
                    err instanceof Error ? err.message : String(err)
                );
            }
        } finally {
            Observability.setLabeledGauge(
                'observability_collector_duration_ms',
                labels,
                Math.round((performance.now() - startedAt) * 100) / 100
            );
        }
    }

    start(query: DbQuery, opts: DbStatsOptions): void {
        if (this.cheapTimer || this.expensiveTimer) return;
        let nextCheapAt = Date.now() + opts.intervalMs;
        let nextExpensiveAt = Date.now() + opts.expensiveIntervalMs;
        void this.collect(query, opts, 'all');
        const collectDue = () => {
            const now = Date.now();
            const cheapDue = now >= nextCheapAt;
            const expensiveDue = now >= nextExpensiveAt;
            if (!cheapDue && !expensiveDue) return;
            // Retain both deadlines until the previous batch releases the database work.
            if (this.collectorsInFlight || Observability.getLevel() < 2) return;
            if (cheapDue) nextCheapAt = now + opts.intervalMs;
            if (expensiveDue) nextExpensiveAt = now + opts.expensiveIntervalMs;
            void this.collect(
                query,
                opts,
                cheapDue && expensiveDue
                    ? 'all'
                    : cheapDue
                      ? 'cheap'
                      : 'expensive'
            );
        };
        this.cheapTimer = setInterval(collectDue, opts.intervalMs);
        this.expensiveTimer = setInterval(collectDue, opts.expensiveIntervalMs);
        this.cheapTimer.unref?.();
        this.expensiveTimer.unref?.();
    }

    stop(): void {
        if (this.cheapTimer) clearInterval(this.cheapTimer);
        if (this.expensiveTimer) clearInterval(this.expensiveTimer);
        this.cheapTimer = undefined;
        this.expensiveTimer = undefined;
    }
}
