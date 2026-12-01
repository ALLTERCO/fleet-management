import {Injectable} from '@nestjs/common';

import {
    appendRow,
    emptyBatch,
    keyOf,
    newestSecondByKey,
    secondOf
} from '../utils/energyEmStatsQueue.util';

import type {EmStatsBatch, EmStatsRow} from '../types/energyEmStatsQueue.types';
import type {QueuedRow} from '../types/energyEmStatsQueueServices.types';

export class EmStatsQueue {
    // Rows that may still take a same-second frame, by key and second.
    #open = new Map<string, QueuedRow>();
    // Retried rows; their combine rule is unknown, so they never merge.
    #sealed: EmStatsBatch = emptyBatch();

    enqueue(row: EmStatsRow): void {
        const second = secondOf(row);
        const queued = this.#open.get(second);
        if (!queued) {
            this.#open.set(second, {row: {...row}, carried: false});
            return;
        }
        queued.row.value = row.isDelta
            ? queued.row.value + row.value
            : row.value;
    }

    size(): number {
        return this.#sealed.p_ts.length + this.#open.size;
    }

    // Everything buffered (shutdown, identity change, tests).
    drain(): EmStatsBatch {
        const batch = this.#sealed;
        for (const queued of this.#open.values()) appendRow(batch, queued.row);
        this.#sealed = emptyBatch();
        this.#open = new Map();
        return batch;
    }

    // Holds each key's newest second back so a second frame stamped with it still joins
    drainSettled(): EmStatsBatch {
        const newest = newestSecondByKey(this.#open.values());
        const batch = this.#sealed;
        const kept = new Map<string, QueuedRow>();
        for (const [second, queued] of this.#open) {
            if (
                !queued.carried &&
                newest.get(keyOf(queued.row)) === queued.row.ts
            ) {
                kept.set(second, {row: queued.row, carried: true});
            } else {
                appendRow(batch, queued.row);
            }
        }
        this.#sealed = emptyBatch();
        this.#open = kept;
        return batch;
    }

    // Re-queues ahead of buffered rows so the oldest data stays oldest in PG
    prepend(batch: EmStatsBatch): void {
        const next = this.#sealed;
        this.#sealed = {
            p_device: batch.p_device.concat(next.p_device),
            p_organization_id: (
                batch.p_organization_id ?? batch.p_device.map(() => null)
            ).concat(next.p_organization_id ?? next.p_device.map(() => null)),
            p_tag: batch.p_tag.concat(next.p_tag),
            p_domain: batch.p_domain.concat(next.p_domain),
            p_phase: batch.p_phase.concat(next.p_phase),
            p_channel: batch.p_channel.concat(next.p_channel),
            p_ts: batch.p_ts.concat(next.p_ts),
            p_val: batch.p_val.concat(next.p_val)
        };
    }
}

/** What EmStatsQueueService offers its takers. */
interface EmStatsQueueServiceContract
    extends Pick<EmStatsQueueService, 'emStatsQueue'> {}

@Injectable()
export class EmStatsQueueService implements EmStatsQueueServiceContract {
    // Process-wide singleton — production wiring point.
    readonly emStatsQueue = new EmStatsQueue();
}
