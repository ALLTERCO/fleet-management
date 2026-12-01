// Coalesced by device id; each row carries its own time and flush keeps the newest

import {Injectable} from '@nestjs/common';

import {failedRow, mergeSeen} from '../../utils/deviceConnectionSeenQueue.util';
import {DeviceConnectionFence, fenceWrites} from '../deviceConnectionFence';

import type {
    ConnectedDevice,
    DeviceSeenBatch,
    DeviceSeenRow
} from '../../types/deviceIngress/deviceConnectionDeviceSeenQueue.types';

// One per process: the ingress gate enqueues, DeviceSeenFlusher drains
@Injectable()
export class DeviceSeenQueue {
    // One row per device: the newest time, and the latest connect's posture.
    #latest = new Map<string, DeviceSeenRow>();

    public constructor(
        private readonly connectionFence: DeviceConnectionFence
    ) {}

    enqueue(row: DeviceSeenRow): void {
        const fence =
            row.fence ??
            this.connectionFence.deviceFence(row.reportedExternalId);
        const stamped = fence ? {...row, fence} : row;
        const previous = this.#latest.get(row.reportedExternalId);
        this.#latest.set(
            row.reportedExternalId,
            previous ? mergeSeen(previous, stamped) : stamped
        );
    }

    // The devices this process holds a connection for were seen just now.
    stampConnected(devices: Iterable<ConnectedDevice>, atMs: number): void {
        for (const device of devices) {
            if (device.presence !== 'online') continue;
            this.enqueue({
                reportedExternalId: device.shellyID,
                seenAtMs: atMs,
                posture: null
            });
        }
    }

    size(): number {
        return this.#latest.size;
    }

    drain(): DeviceSeenBatch {
        const rows = [...this.#latest.values()];
        this.#latest.clear();
        return {
            p_external: rows.map((r) => r.reportedExternalId),
            p_seen_at: rows.map((r) => new Date(r.seenAtMs).toISOString()),
            p_transport: rows.map((r) => r.posture?.transport ?? null),
            p_security: rows.map((r) => r.posture?.securityModel ?? null),
            p_risk: rows.map((r) => r.posture?.riskLevel ?? null),
            p_credential: rows.map((r) => r.posture?.credentialId ?? null),
            ...(fenceWrites() ? {fences: rows.map((r) => r.fence)} : {})
        };
    }

    // Re-queue under anything newer so the newer posture wins and time never moves back
    prepend(batch: DeviceSeenBatch): void {
        for (let i = 0; i < batch.p_external.length; i++) {
            const failed = failedRow(batch, i);
            const newer = this.#latest.get(failed.reportedExternalId);
            this.#latest.set(
                failed.reportedExternalId,
                newer ? mergeSeen(failed, newer) : failed
            );
        }
    }
}
