// Periodic refresh of the `fm_custom_kind_in_use` gauge: how many distinct
// custom kinds are currently assigned to a device or group, fleet-wide. The
// value is DB-derived, so it is queried on an interval (a mutation-only gauge
// would read stale after a restart). Leader-gated so only one instance writes.

import {Injectable} from '@nestjs/common';

import * as Observability from '../../../../../platform/observability/Observability';
import {LeaderGate} from '../../../../../platform/redis/services/redisLeaderGate.service';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {
    countCustomKindsInUse,
    type KindRepositoryDeps
} from '../../../adapters/repositories/kindRepository';

const LEADER_NAME = 'custom-kind-gauge';
const GAUGE_NAME = 'custom_kind_in_use';
const LOG_CATEGORY = 'CustomKindGaugeScheduler';

// Pure refresh; exported so a unit test drives it with an injected query.
export async function refreshGauge(deps?: KindRepositoryDeps): Promise<void> {
    try {
        Observability.setGauge(GAUGE_NAME, await countCustomKindsInUse(deps));
    } catch (err) {
        // Counter so a chronically failing query is visible on /metrics, not
        // only in logs (the gauge would otherwise just freeze at its last value).
        Observability.incrementCounter('custom_kind_gauge_refresh_errors');
        getLogger(LOG_CATEGORY).error('custom-kind gauge refresh failed', {
            err
        });
    }
}

/** The gauge scheduler's lifecycle, as the app boot and tests drive it. */
export interface CustomKindGaugeBackgroundWork {
    start(intervalMs: number): void;
    stop(): void;
}

@Injectable()
export class CustomKindGaugeScheduler implements CustomKindGaugeBackgroundWork {
    private readonly logger = getLogger(LOG_CATEGORY);
    private timer: NodeJS.Timeout | null = null;
    private running = false;

    public constructor(private readonly leaderGate: LeaderGate) {}

    /** Start the periodic refresh. Safe to call multiple times. */
    public start(intervalMs: number): void {
        if (this.running) return;
        this.running = true;
        void this.leaderGate.startLeaderGate(LEADER_NAME);
        this.timer = setInterval(() => {
            void this.runOnce();
        }, intervalMs);
        this.timer.unref();
        this.logger.info(
            // The escape is the em-dash the log line has always carried.
            'custom-kind gauge scheduler started \u{2014} every %d ms',
            intervalMs
        );
    }

    /** Stop the scheduler. */
    public stop(): void {
        if (this.timer) clearInterval(this.timer);
        this.timer = null;
        this.running = false;
    }

    private async runOnce(): Promise<void> {
        if (!this.leaderGate.isLeader(LEADER_NAME)) return;
        await refreshGauge();
    }
}
