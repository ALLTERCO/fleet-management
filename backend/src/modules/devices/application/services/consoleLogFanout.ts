import {Injectable, type OnModuleInit} from '@nestjs/common';

import {
    type ConsoleLogFanoutContract,
    readyConsoleLogFanout
} from './ports/consoleLogFanout.slot';

// Server log lines reach every process's sockets: each process publishes its
// flushed lines, and each peer routes them to its own listeners with the same
// rule (EventDistributor). Best effort, like the console it feeds.

import {tuning} from '../../../../platform/config/tuning';
import {ObservabilityRecorder} from '../../../../platform/observability/services/observabilityRecorder.service';
import {consoleLogSignals} from '../../../../platform/redis/services/redisServices.service';
import {getLogger} from '../../../../platform/shared/services/logging/logger';
import {deliverPeerBatch} from '../../../../platform/shared/websocketAppender';
import {connectConsoleLogDelivery} from './consoleLogDelivery';

import type {ConsoleLogPeerLine} from '../../../../platform/redis/ports';

// A flush holds at most the buffer plus one drop notice per tenant.
const maxBatchLines = () => tuning.ws.streamMaxlen * 2;

const PEER_LINE_KEYS = new Set([
    'coloredPart',
    'log',
    'color',
    'category',
    'tenantId',
    'tenantSafe',
    'deviceId'
]);

function optional(value: unknown, type: 'string' | 'boolean'): boolean {
    return value === undefined || typeof value === type;
}

// Defence in depth on the internal boundary: every field has its type, and an
// unknown field means an unknown shape.
export function isPeerLine(value: unknown): value is ConsoleLogPeerLine {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        return false;
    }
    const line = value as Record<string, unknown>;
    return (
        Object.keys(line).every((key) => PEER_LINE_KEYS.has(key)) &&
        typeof line.log === 'string' &&
        typeof line.coloredPart === 'string' &&
        typeof line.color === 'string' &&
        optional(line.category, 'string') &&
        optional(line.tenantId, 'string') &&
        optional(line.tenantSafe, 'boolean') &&
        optional(line.deviceId, 'string')
    );
}

@Injectable()
export class ConsoleLogFanout
    implements ConsoleLogFanoutContract, OnModuleInit
{
    private readonly logger = getLogger('console-log-fanout');

    // Never disconnected: shutdown lines after Nest closes still reach peers until Redis quits.
    constructor(
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    onModuleInit(): void {
        connectConsoleLogDelivery();
    }

    // At most one publish in flight, so a stalled Redis holds one batch, not a
    // queue of them; local delivery never waits for it.
    private publishInFlight = false;

    private countDropped(stage: 'publish' | 'receive', lines: number): void {
        if (lines <= 0) return;
        this.observabilityRecorder.incrementLabeledCounter(
            'console_log_fanout_dropped_total',
            {stage},
            lines
        );
    }

    /** Shares a flushed batch with the peers. Never awaited by local delivery. */
    publishConsoleLogBatch(lines: readonly ConsoleLogPeerLine[]): void {
        if (lines.length === 0) return;
        if (this.publishInFlight) {
            this.countDropped('publish', lines.length);
            return;
        }
        const batch = lines.slice(0, maxBatchLines());
        this.countDropped('publish', lines.length - batch.length);
        this.publishInFlight = true;
        consoleLogSignals
            .publish(batch)
            .catch(() => this.countDropped('publish', batch.length))
            .finally(() => {
                this.publishInFlight = false;
            });
    }

    // More than a peer flush can hold, or a malformed line, is dropped and counted.
    peerBatch(lines: readonly unknown[]): ConsoleLogPeerLine[] {
        const kept = lines.slice(0, maxBatchLines()).filter(isPeerLine);
        this.countDropped('receive', lines.length - kept.length);
        return kept;
    }

    /** Subscribes to the peers' lines. Never rejects: boot does not wait on it or
     *  fail for it; the console is best effort. True when subscribed. */
    async startConsoleLogFanout(): Promise<boolean> {
        try {
            await consoleLogSignals.on((lines) => {
                void deliverPeerBatch(this.peerBatch(lines));
            });
            return true;
        } catch (err) {
            this.logger.warn(
                'console log fan-out subscribe failed (continuing)',
                {err}
            );
            return false;
        }
    }
}

export function publishConsoleLogBatch(
    ...args: Parameters<ConsoleLogFanout['publishConsoleLogBatch']>
): ReturnType<ConsoleLogFanout['publishConsoleLogBatch']> {
    return readyConsoleLogFanout().publishConsoleLogBatch(...args);
}

export function peerBatch(
    ...args: Parameters<ConsoleLogFanout['peerBatch']>
): ReturnType<ConsoleLogFanout['peerBatch']> {
    return readyConsoleLogFanout().peerBatch(...args);
}

export function startConsoleLogFanout(
    ...args: Parameters<ConsoleLogFanout['startConsoleLogFanout']>
): ReturnType<ConsoleLogFanout['startConsoleLogFanout']> {
    return readyConsoleLogFanout().startConsoleLogFanout(...args);
}
