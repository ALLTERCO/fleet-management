// Separate from clientDeviceUsage.ts: Redis ports -> Observability -> exporter would cycle.

import {Injectable} from '@nestjs/common';

import {tuning} from '../../config/tuning';
import {LeaderGate} from '../../redis/services/redisLeaderGate.service';
import {kv} from '../../redis/services/redisServices.service';
import {type CategoryLogger} from '../../shared/services/logging/logger';
import {LoggerFactory} from '../../shared/services/logging/loggerFactory';
import {withTimeout} from '../../shared/services/withTimeout';
import {formatError} from '../../shared/utils/formatError';
import {
    adoptClientDeviceUsage,
    currentClientDeviceUsage,
    DEVICE_USAGE_CACHE_TTL_MS,
    readClientDeviceUsageSnapshot,
    type SharedClientDeviceUsage
} from './clientDeviceUsage';

const LEADER_NAME = 'client-device-usage';
// Peers copy the shared snapshot this often; the query itself runs hourly.
export const DEVICE_USAGE_SAMPLE_INTERVAL_MS = 60_000;
const SHARED_TTL_SEC = (2 * DEVICE_USAGE_CACHE_TTL_MS) / 1000;
// A hung store call would otherwise hold the in-flight guard forever.
const STORE_BOUND_MS = 2_000;

export function sharedClientDeviceUsageKey(): string {
    return `${tuning.redis.keyPrefix}:client-device-usage:v1`;
}

function isSharedClientDeviceUsage(
    value: unknown
): value is SharedClientDeviceUsage {
    return (
        typeof value === 'object' &&
        value !== null &&
        'rows' in value &&
        Array.isArray(value.rows) &&
        'refreshedAtMs' in value &&
        typeof value.refreshedAtMs === 'number' &&
        'queryAvailable' in value &&
        typeof value.queryAvailable === 'boolean'
    );
}

/** Copies the leader's device-usage snapshot to every process; the leader refreshes and shares it. */
@Injectable()
export class ClientDeviceUsageSampler {
    private readonly logger: CategoryLogger;
    private samplingTimer: ReturnType<typeof setInterval> | undefined;
    private sampling = false;

    public constructor(
        loggerFactory: LoggerFactory,
        private readonly leaderGate: LeaderGate
    ) {
        this.logger = loggerFactory.get('client-device-usage');
    }

    public start(): void {
        if (this.samplingTimer) return;
        void this.leaderGate
            .startLeaderGate(LEADER_NAME)
            .then(() => this.sampleSafely());
        this.samplingTimer = setInterval(() => {
            void this.sampleSafely();
        }, DEVICE_USAGE_SAMPLE_INTERVAL_MS);
        this.samplingTimer.unref?.();
    }

    public stop(): void {
        if (!this.samplingTimer) return;
        clearInterval(this.samplingTimer);
        this.samplingTimer = undefined;
    }

    // The leader adopts first, so a new leader keeps the old leader's hour.
    public async sample(): Promise<void> {
        await this.adoptSharedSnapshot();
        if (!this.leaderGate.isLeader(LEADER_NAME)) return;
        await readClientDeviceUsageSnapshot();
        const current = currentClientDeviceUsage();
        if (!current) return;
        await withTimeout(
            () =>
                kv.set(
                    sharedClientDeviceUsageKey(),
                    JSON.stringify(current),
                    SHARED_TTL_SEC
                ),
            STORE_BOUND_MS,
            'device usage copy write'
        );
    }

    private async adoptSharedSnapshot(): Promise<void> {
        // A store outage or an unreadable copy must not stop the leader's own refresh.
        try {
            const raw = await withTimeout(
                () => kv.get(sharedClientDeviceUsageKey()),
                STORE_BOUND_MS,
                'device usage copy read'
            );
            if (!raw) return;
            const shared: unknown = JSON.parse(raw);
            if (isSharedClientDeviceUsage(shared))
                adoptClientDeviceUsage(shared);
        } catch (err) {
            this.logger.warn('device usage copy failed', {err});
        }
    }

    private async sampleSafely(): Promise<void> {
        // A stalled Redis must not pile up one sample per tick.
        if (this.sampling) return;
        this.sampling = true;
        try {
            await this.sample();
        } catch (err) {
            this.logger.warn('device usage sample failed', {err});
        } finally {
            this.sampling = false;
        }
    }
}
