// device.fn_event_log_add_batch param mapping. Kept beside the row shape so
// the logger (and any future overflow drainer) persist rows identically.

import {Injectable} from '@nestjs/common';

import {
    escapeUnsafeDeep,
    jsonTextMayBeUnsafe
} from '../../../../../platform/shared/utils/escapeUnsafeText';
import {
    fenceArrays,
    fenceParams,
    readFencedWrite,
    settleFencedWrite
} from '../ports/deviceFence.slot';

import type {DeviceEventBatchRow} from './deviceEventRow';

// callMethod is injected at boot to keep this off the PostgresProvider import
// graph — importing it directly closes a logger->DB->device->logger cycle.
type CallMethod = (
    method: string,
    params: Record<string, unknown>
) => Promise<unknown>;

/** Rows stored, and rows whose device was deleted before they drained. */
export interface DeviceEventWriteResult {
    accepted: number;
    skipped: number;
}

// Second line behind the frame boundary: jsonb refuses NUL and lone surrogates,
// so escape them here too instead of failing the whole shared batch.
function serializeRows(rows: readonly object[]): string {
    const json = JSON.stringify(rows);
    if (!jsonTextMayBeUnsafe(json)) return json;
    return JSON.stringify(escapeUnsafeDeep(rows).value);
}

function readWriteResult(result: unknown): DeviceEventWriteResult {
    const row = (result as {rows?: ReadonlyArray<Record<string, unknown>>})
        ?.rows?.[0];
    const accepted = Number(row?.accepted);
    const skipped = Number(row?.skipped);
    if (!Number.isInteger(accepted) || !Number.isInteger(skipped)) {
        throw new Error(
            'device.fn_event_log_add_batch returned no accepted/skipped counts'
        );
    }
    return {accepted, skipped};
}

/** What WriteDeviceEventRow offers its takers. */
export interface WriteDeviceEventRowContract
    extends Pick<
        WriteDeviceEventRow,
        'setDeviceEventLogCallMethod' | 'writeDeviceEventRowBatch'
    > {}

@Injectable()
export class WriteDeviceEventRow implements WriteDeviceEventRowContract {
    private callMethod: CallMethod | undefined;

    setDeviceEventLogCallMethod(fn: CallMethod): void {
        this.callMethod = fn;
    }

    async writeDeviceEventRowBatch(
        rows: DeviceEventBatchRow[]
    ): Promise<DeviceEventWriteResult> {
        if (!this.callMethod) {
            throw new Error('device event log writer not initialized');
        }
        // JSONB param must be pre-stringified (callMethod convention). prev/next
        // ride along as raw values; the SQL extracts them with e->'prev'.
        // Device events are facts: late ones within the grace are kept.
        // The SQL drops the rows of a fenced lease by their lease_id.
        const result = await this.callMethod(
            'device.fn_event_log_add_batch_organization_fenced',
            {
                p_entries: serializeRows(
                    rows.map(({fence, ...row}) => ({
                        ...row,
                        lease_id: fence?.leaseId
                    }))
                ),
                ...fenceArrays(rows.map((row) => row.fence)),
                ...fenceParams()
            }
        );
        settleFencedWrite(
            'device_event',
            readFencedWrite(
                (result as {rows?: Record<string, unknown>[]})?.rows?.[0]
            )
        );
        return readWriteResult(result);
    }
}
