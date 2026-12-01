// Exactly-once status writes shared by the Redis drainer and the direct fallback.

import {rawCall} from '../../../../../platform/database/PostgresProvider';
import {noteLiveWrite} from '../../../../../platform/observability/services/liveWriteLatency';
import {statusFieldQuery} from '../../utils/shelly.dataTypes';
import {
    fenceColumns,
    fenceParams,
    readFencedWrite,
    settleFencedWrite
} from '../ports/deviceFence.slot';

import type {
    StatusBatch,
    StatusSourceDevice
} from '../../../public/types/devices.batchCoalescer.types';

export type StatusReceiptWriter = 'direct' | 'stream';

export function sliceStatusBatch(
    batch: StatusBatch,
    start: number,
    end?: number
): StatusBatch {
    return selectStatusRows(
        batch,
        (i) => i >= start && (end === undefined || i < end)
    );
}

/** Rows device.status stores; projection still takes the full batch. */
export function storedStatusRows(batch: StatusBatch): StatusBatch {
    return selectStatusRows(
        batch,
        (i) => statusFieldQuery(batch.p_field[i]) === undefined
    );
}

function selectStatusRows(
    batch: StatusBatch,
    keep: (row: number) => boolean
): StatusBatch {
    const pick = <T>(values: readonly T[]) => values.filter((_, i) => keep(i));
    return {
        p_ts: pick(batch.p_ts),
        p_id: pick(batch.p_id),
        p_field: pick(batch.p_field),
        p_field_group: pick(batch.p_field_group),
        p_value: pick(batch.p_value),
        p_prev_value: pick(batch.p_prev_value)
    };
}

/** Writes chunks without a receipt and returns only the rows this call inserted, for projection. */
export async function pushStatusBatches(
    writer: StatusReceiptWriter,
    batch: StatusBatch,
    rowBatchIds: readonly string[],
    sourceDevices: readonly StatusSourceDevice[] = []
): Promise<StatusBatch> {
    const receipt = {
        p_writer: writer,
        p_batch_ids: [...new Set(rowBatchIds)],
        p_row_batch_ids: rowBatchIds,
        ...batch
    };
    const result = await timedStatusCall(
        'device.fn_status_push_organization_fenced',
        {
            ...receipt,
            p_organization_id: batch.p_id.map(
                (id) =>
                    sourceDevices.find((source) => source.deviceListId === id)
                        ?.organizationId ?? null
            ),
            ...fenceColumns(
                sourceDevices.map((source) => ({
                    device: source.deviceListId,
                    fence: source.fence
                }))
            ),
            ...fenceParams()
        }
    );
    const row = (result as {rows?: Record<string, unknown>[]})?.rows?.[0];
    const fenced = readFencedWrite(row);
    settleFencedWrite('status', fenced);
    const fencedLeases = new Set(fenced.fencedLeases);
    const dropped = fenceParams().p_enforce
        ? new Set(
              sourceDevices
                  .filter(
                      (source) =>
                          source.fence && fencedLeases.has(source.fence.leaseId)
                  )
                  .map((source) => source.deviceListId)
          )
        : new Set<number>();
    const originKept: unknown = row?.origin_kept;
    if (
        !Array.isArray(originKept) ||
        originKept.length !== batch.p_id.length ||
        originKept.some((value) => typeof value !== 'boolean')
    )
        throw new Error('organization_status_origin_result_invalid');
    return ownedRows(batch, rowBatchIds, row?.batch_ids, dropped, originKept);
}

// Failures count too: a timed-out write is the slowest answer the database gave.
async function timedStatusCall(
    method: string,
    params: Record<string, unknown>
): Promise<unknown> {
    const started = performance.now();
    try {
        return await rawCall(method, params);
    } finally {
        noteLiveWrite('status', performance.now() - started);
    }
}

function ownedRows(
    batch: StatusBatch,
    rowBatchIds: readonly string[],
    owned: unknown,
    droppedDevices: ReadonlySet<number>,
    originKept: readonly boolean[]
): StatusBatch {
    if (!Array.isArray(owned)) {
        throw new Error('invalid status push database result');
    }
    const ownedIds = new Set(owned);
    return selectStatusRows(
        batch,
        (i) =>
            originKept[i] &&
            ownedIds.has(rowBatchIds[i]) &&
            !droppedDevices.has(batch.p_id[i])
    );
}
