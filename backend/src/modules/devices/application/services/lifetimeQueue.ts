// Bounded in-memory buffer for device_em.lifetime_counters UPSERTs.
// Parallel to emStatsQueue: every delta-tagged stats row also enqueues
// the absolute cumulative reading here. Flush path runs in the same
// interval that flushes em-stats; the upstream UPSERT pre-aggregates
// by (device, channel, tag) so duplicate rows in a batch collapse.

import {Injectable} from '@nestjs/common';

import {deviceFenceById, fenceWrites} from './ports/deviceFence.slot';

import type {DeviceFence} from '../../public/types/devices.fence.types';

export interface LifetimeRow {
    deviceId: number;
    organizationId?: string;
    channel: number;
    tag: string;
    // Absolute reading in the tag's native unit (Wh for AC energy, Ah for bm
    // charge/discharge) — NOT the delta.
    cumulativeWh: number;
    // Electrical domain — part of the counter identity so DC Ah and AC Wh
    // counters coexist on the same channel/tag.
    domain: string;
    ts: number;
}

export interface LifetimeBatch {
    p_device: number[];
    p_organization_id?: (string | null)[];
    p_channel: number[];
    p_tag: string[];
    p_cumulative: number[];
    p_ts: number[];
    p_domain: string[];
    // Per row: the connection that observed it. Present only with the fence on.
    fences?: Array<DeviceFence | undefined>;
}

export class LifetimeQueue {
    // Built on first use, not at import: choosing the fence reads the port,
    // which is not wired yet when this module loads.
    #batch: LifetimeBatch | undefined;

    private current(): LifetimeBatch {
        this.#batch ??= emptyBatch();
        return this.#batch;
    }

    enqueue(row: LifetimeRow): void {
        const current = this.current();
        current.p_device.push(row.deviceId);
        if (row.organizationId && !current.p_organization_id)
            current.p_organization_id = Array(current.p_device.length - 1).fill(
                null
            );
        current.p_organization_id?.push(row.organizationId ?? null);
        current.p_channel.push(row.channel);
        current.p_tag.push(row.tag);
        current.p_cumulative.push(row.cumulativeWh);
        current.p_ts.push(row.ts);
        current.p_domain.push(row.domain);
        current.fences?.push(deviceFenceById(row.deviceId));
    }

    // Reads no port: the queue flusher calls it on every timer tick.
    size(): number {
        return this.#batch?.p_ts.length ?? 0;
    }

    drain(): LifetimeBatch {
        const snapshot = this.current();
        this.#batch = emptyBatch();
        return snapshot;
    }

    prepend(batch: LifetimeBatch): void {
        const next = this.current();
        this.#batch = {
            p_device: batch.p_device.concat(next.p_device),
            p_organization_id: (
                batch.p_organization_id ?? batch.p_device.map(() => null)
            ).concat(next.p_organization_id ?? next.p_device.map(() => null)),
            p_channel: batch.p_channel.concat(next.p_channel),
            p_tag: batch.p_tag.concat(next.p_tag),
            p_cumulative: batch.p_cumulative.concat(next.p_cumulative),
            p_ts: batch.p_ts.concat(next.p_ts),
            p_domain: batch.p_domain.concat(next.p_domain),
            ...(next.fences
                ? {fences: (batch.fences ?? []).concat(next.fences)}
                : {})
        };
    }
}

function emptyBatch(): LifetimeBatch {
    return {
        p_device: [],
        p_channel: [],
        p_tag: [],
        p_cumulative: [],
        p_ts: [],
        p_domain: [],
        ...(fenceWrites() ? {fences: []} : {})
    };
}

/** What LifetimeQueueService offers its takers. */
export interface LifetimeQueueServiceContract
    extends Pick<LifetimeQueueService, 'lifetimeQueue'> {}

@Injectable()
export class LifetimeQueueService implements LifetimeQueueServiceContract {
    readonly lifetimeQueue = new LifetimeQueue();
}
