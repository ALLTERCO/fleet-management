// Byte-bounded so a push burst cannot fill Redis; a refused push is refilled by a pull

import {DeviceConnectionFenceFacade} from '@modules/device-connection/public/facade/deviceConnection.fence.facade';
// Import tuning directly: the config barrel forms an import cycle through ShellyEmHandler
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {isRedisWriteBackpressureError} from '@platform/redis/services/redisCommandBackpressure.service';
import {rateLimiter} from '@platform/redis/services/redisServices.service';
import {blockingStream, commandStream} from '@platform/redis/streamClients';
import {getLogger} from '@platform/shared/services/logging/logger';

import {METRIC} from '../../types/energyMetrics.types';
import {parseEmSyncKeyset} from '../../utils/energyEmSyncRecordEntry.util';
import {
    isEmSyncSaturated,
    isValidEmSyncCursor
} from '../../utils/energyEmSyncStream.util';
import {EmSyncPushBatcher} from './emSyncPushBatcher';
import {encodeEmSyncRecordPush} from './emSyncRecordEntry';

import type {
    ByteBudgetGroup,
    ByteBudgetGroupOptions,
    ByteLedgerKeys,
    RedisStream
} from '@platform/redis/RedisStream';
import type {EmSyncBlock} from '../../types/energyEmSyncCoalescer.types';
import type {EmSyncRecordPush} from '../../types/energyEmSyncRecordEntry.types';
import type {
    EmSyncBufferPressure,
    EmSyncPullPauseReason
} from '../../types/energyEmSyncStream.types';
import type {EmSyncPullPauseLimits} from '../../types/energyEmSyncStreamDevice.types';

const MAX_BYTES = tuning.energy.emSyncStreamMaxBytes;
const HEALTH_LABEL = 'em-sync-buffer';

// Bytes at which history pulls give the database to the push drainer.
export function emSyncPullPauseBytes(
    maxBytes = MAX_BYTES,
    highWaterPct = tuning.energy.emSyncCatchupHighWaterPct
): number {
    return Math.floor((maxBytes * highWaterPct) / 100);
}

const DEFAULT_PAUSE_LIMITS: EmSyncPullPauseLimits = {
    pauseBytes: emSyncPullPauseBytes(),
    maxAgeMs: tuning.energy.emSyncPullPauseAgeMs
};

// Fresh data first: pulls wait while pushes queue up in bytes or in age.
export function emSyncPullPauseReason(
    pressure: EmSyncBufferPressure,
    limits: EmSyncPullPauseLimits = DEFAULT_PAUSE_LIMITS
): EmSyncPullPauseReason | null {
    if (pressure.bytes >= limits.pauseBytes) return 'bytes';
    if ((pressure.oldestAgeMs ?? 0) >= limits.maxAgeMs) return 'age';
    return null;
}

/** What EmSyncStream offers its takers. */
interface EmSyncStreamContract
    extends Pick<
        EmSyncStream,
        | 'readEmSyncBufferPressure'
        | 'readEmSyncOldestId'
        | 'readEmSyncKeysets'
        | 'observeEmSyncStreamHealth'
        | 'enqueueEmSyncRecords'
        | 'enqueueEmSyncBlock'
        | 'getEmSyncStream'
        | 'getEmSyncDrainerStream'
    > {}

@Injectable()
export class EmSyncStream implements EmSyncStreamContract {
    private static readonly STREAM_KEY = tuning.energy.emSyncStreamKey;

    private static readonly BYTE_LEDGER: ByteLedgerKeys = {
        ledgerKey: `${EmSyncStream.STREAM_KEY}:ledger`,
        bytesKey: `${EmSyncStream.STREAM_KEY}:bytes`,
        sharedKey: `${EmSyncStream.STREAM_KEY}:keysets`
    };

    private static readonly MAXLEN = tuning.energy.emSyncStreamMaxlen;

    private static readonly TTL_MS = tuning.energy.emSyncStreamTtlMs;

    private static readonly SATURATION_CHECK_MS =
        tuning.energy.emSyncSaturationCheckMs;

    private readonly logger = getLogger('em-sync-stream');

    private stream: RedisStream | undefined;

    private drainerStream: RedisStream | undefined;

    private pushBatcher: EmSyncPushBatcher | undefined;

    private lastSaturationCheckMs = 0;

    private lastHealthCheckMs = 0;

    public constructor(
        private readonly connectionFence: DeviceConnectionFenceFacade,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    private getStream(): RedisStream {
        if (!this.stream) {
            this.stream = commandStream('em-sync', EmSyncStream.STREAM_KEY, {
                byteLedger: EmSyncStream.BYTE_LEDGER
            });
        }
        return this.stream;
    }

    private getDrainerStream(): RedisStream {
        if (!this.drainerStream) {
            this.drainerStream = blockingStream(
                'em-sync',
                EmSyncStream.STREAM_KEY,
                {
                    byteLedger: EmSyncStream.BYTE_LEDGER
                }
            );
        }
        return this.drainerStream;
    }

    async readEmSyncBufferPressure(): Promise<EmSyncBufferPressure> {
        const s = this.getStream();
        const [bytes, depth, oldestAgeMs] = await Promise.all([
            s.accountedBytes(),
            s.length(),
            s.oldestAgeMs()
        ]);
        return {bytes, depth, oldestAgeMs};
    }

    readEmSyncOldestId(): Promise<string | null> {
        return this.getStream().oldestId();
    }

    // A missing or malformed key list is left out, so its entries count as poison
    async readEmSyncKeysets(
        ids: readonly string[]
    ): Promise<Map<string, string[]>> {
        const keysets = new Map<string, string[]>();
        if (ids.length === 0) return keysets;
        const values = await this.getDrainerStream().sharedValues(ids);
        ids.forEach((id, i) => {
            const keys = parseEmSyncKeyset(values[i] ?? null);
            if (keys) keysets.set(id, keys);
        });
        return keysets;
    }

    private async observeSaturation(s: RedisStream): Promise<void> {
        if (EmSyncStream.SATURATION_CHECK_MS <= 0) return;
        const now = Date.now();
        if (now - this.lastSaturationCheckMs < EmSyncStream.SATURATION_CHECK_MS)
            return;
        this.lastSaturationCheckMs = now;
        let bytes: number;
        try {
            bytes = await s.accountedBytes();
        } catch (err) {
            this.logger.debug('em-sync saturation probe failed', {err});
            return;
        }
        if (!isEmSyncSaturated(bytes, emSyncPullPauseBytes())) return;
        this.observabilityRecorder.incrementCounter(
            METRIC.emSyncBufferSaturated
        );
        this.logger.warn(
            'em-sync push buffer high bytes=%d budget=%d: history pulls pause; restore drainer/Postgres throughput',
            bytes,
            MAX_BYTES
        );
    }

    async observeEmSyncStreamHealth(
        group: string,
        minIntervalMs = EmSyncStream.SATURATION_CHECK_MS
    ): Promise<void> {
        const now = Date.now();
        if (minIntervalMs > 0 && now - this.lastHealthCheckMs < minIntervalMs)
            return;
        this.lastHealthCheckMs = now;
        const s = this.getStream();
        try {
            const [pressure, pending] = await Promise.all([
                this.readEmSyncBufferPressure(),
                s.pendingSummary(group)
            ]);
            this.observabilityRecorder.setLabeledGauge(
                'stream_length',
                {stream: HEALTH_LABEL},
                pressure.depth
            );
            this.observabilityRecorder.setLabeledGauge(
                'stream_oldest_age_ms',
                {stream: HEALTH_LABEL},
                pressure.oldestAgeMs ?? 0
            );
            this.observabilityRecorder.setLabeledGauge(
                'stream_pending_entries',
                {stream: HEALTH_LABEL},
                pending.count
            );
            this.observabilityRecorder.setGauge(
                METRIC.emSyncBufferBytes,
                pressure.bytes
            );
        } catch (err) {
            this.logger.debug('em-sync health probe failed', {err});
        }
    }

    private getPushBatcher(): EmSyncPushBatcher {
        if (!this.pushBatcher) {
            this.pushBatcher = new EmSyncPushBatcher({
                lingerMs: tuning.energy.emSyncPushBatchMs,
                maxEntries: tuning.energy.emSyncPushBatchMaxEntries,
                append: this.appendWithinBudget.bind(this)
            });
        }
        return this.pushBatcher;
    }

    // One entry per record; the push is admitted whole or refused whole.
    async enqueueEmSyncRecords(push: EmSyncRecordPush): Promise<boolean> {
        const encoded = encodeEmSyncRecordPush({
            ...push,
            fence:
                push.fence ?? this.connectionFence.deviceFenceById(push.device)
        });
        if (encoded.entries.length === 0) return true;
        return this.getPushBatcher().add({
            entries: encoded.entries,
            shared: {field: encoded.keyset.id, value: encoded.keyset.value}
        });
    }

    // A block of rows: a rejected block queued again on purpose.
    async enqueueEmSyncBlock(block: EmSyncBlock): Promise<boolean> {
        if (!isValidEmSyncCursor(block.cursor)) {
            this.observabilityRecorder.incrementCounter(
                METRIC.emSyncBufferInvalidCursors
            );
            this.logger.error(
                'em-sync buffer rejected invalid cursor device=%s channel=%s created=%s',
                block.cursor.device,
                block.cursor.channel,
                block.cursor.created
            );
            return false;
        }
        const fence =
            block.cursor.fence ??
            this.connectionFence.deviceFenceById(block.cursor.device);
        const carried = fence
            ? {...block, cursor: {...block.cursor, fence}}
            : block;
        const [stored] = await this.appendWithinBudget([
            {entries: [{block: JSON.stringify(carried)}]}
        ]);
        return stored;
    }

    // One Redis call; per group, true only when every entry of it was stored.
    private async appendWithinBudget(
        groups: ByteBudgetGroup[]
    ): Promise<boolean[]> {
        const s = this.getStream();
        try {
            const results = await s.appendGroupsWithinByteBudget(
                groups,
                EmSyncStream.budgetOptions()
            );
            const stored = results.filter((ids) => ids !== null).length;
            this.observabilityRecorder.incrementCounter(
                METRIC.emSyncPushBatches
            );
            this.observabilityRecorder.incrementCounter(
                METRIC.emSyncBufferEnqueued,
                stored
            );
            this.observabilityRecorder.incrementCounter(
                METRIC.emSyncBufferCapacityRejected,
                groups.length - stored
            );
            await this.observeSaturation(s);
            await this.observeEmSyncStreamHealth('em-sync-drainer');
            return results.map((ids) => ids !== null);
        } catch (err) {
            this.observabilityRecorder.incrementCounter(
                METRIC.emSyncBufferEnqueueErrors
            );
            if (!isRedisWriteBackpressureError(err)) {
                this.logger.error('em-sync buffer enqueue failed', {err});
            }
            return groups.map(() => false);
        }
    }

    getEmSyncStream(): RedisStream {
        return this.getStream();
    }

    getEmSyncDrainerStream(): RedisStream {
        return this.getDrainerStream();
    }

    private static budgetOptions(): ByteBudgetGroupOptions {
        return {
            budgetBytes: MAX_BYTES,
            cap: EmSyncStream.MAXLEN,
            ttlMs: EmSyncStream.TTL_MS,
            rateCheck: tuning.redis.rateLimitEnabled
                ? () =>
                      rateLimiter.consume(
                          `xadd:${EmSyncStream.STREAM_KEY}`,
                          tuning.redis.rateLimitCapacity,
                          tuning.redis.rateLimitRefillPerSec
                      )
                : undefined,
            rateLabel: 'em-sync-buffer'
        };
    }
}
