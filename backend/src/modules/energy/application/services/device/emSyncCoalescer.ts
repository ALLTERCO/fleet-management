// Each split keeps its own cursor so a failed later write cannot skip the bookmark

import {Injectable} from '@nestjs/common';

import {measurementFields} from '../../utils/energyEmRecordRows.util';
import {
    appendRows,
    cloneRows,
    emptyRows,
    hasOtherLease,
    isEmSyncBlock,
    splitEmSyncBlock
} from '../../utils/energyEmSyncCoalescer.util';
import {
    emSyncRecordKeyset,
    isEmSyncRecordEntry
} from '../../utils/energyEmSyncRecordEntry.util';
import {
    EmRecordRows,
    EmSyncPeriodError,
    parseEmSyncPeriod
} from './emRecordRows';
import {decodeEmSyncRecordEntry} from './emSyncRecordEntry';

import type {StreamEntry} from '@platform/redis/RedisStream';
import type {
    CoalesceResult,
    EmSyncAtomicWriteBatch,
    EmSyncBlock,
    EmSyncWriteBatch
} from '../../types/energyEmSyncCoalescer.types';
import type {EmSyncRecord} from '../../types/energyEmSyncRecordEntry.types';

type EmSyncKeysets = ReadonlyMap<string, readonly string[]>;

// Key lists the record entries refer to, each once.
export function emSyncRecordKeysetIds(
    entries: ReadonlyArray<StreamEntry>
): string[] {
    const ids = new Set<string>();
    for (const entry of entries) {
        const id = emSyncRecordKeyset(entry.fields);
        if (id && isEmSyncRecordEntry(entry.fields)) ids.add(id);
    }
    return [...ids];
}

/** What EmSyncCoalescer offers its takers. */
interface EmSyncCoalescerContract
    extends Pick<
        EmSyncCoalescer,
        'coalesceEmSyncBatches' | 'coalesceEmSyncAtomicBatches'
    > {}

@Injectable()
export class EmSyncCoalescer implements EmSyncCoalescerContract {
    private readonly NO_KEYSETS: EmSyncKeysets = new Map();

    public constructor(private readonly emRecordRows: EmRecordRows) {}

    coalesceEmSyncBatches(
        entries: ReadonlyArray<StreamEntry>,
        maxRows: number,
        keysets: EmSyncKeysets = this.NO_KEYSETS
    ): CoalesceResult {
        const poisonIds: string[] = [];
        // Preserve arrival order per (device, channel) so cursors stay monotonic.
        const groups = new Map<string, EmSyncWriteBatch[]>();
        const order: string[] = [];

        for (const entry of entries) {
            const block = this.parseEntry(entry, keysets);
            if (block === null) {
                poisonIds.push(entry.id);
                continue;
            }
            const key = `${block.cursor.device}:${block.cursor.channel}`;
            let chain = groups.get(key);
            if (!chain) {
                chain = [];
                groups.set(key, chain);
                order.push(key);
            }
            EmSyncCoalescer.addBlock(chain, block, entry.id, maxRows);
        }

        return {
            batches: order.flatMap((key) => groups.get(key) ?? []),
            poisonIds
        };
    }

    coalesceEmSyncAtomicBatches(
        entries: ReadonlyArray<StreamEntry>,
        maxRows: number,
        keysets: EmSyncKeysets = this.NO_KEYSETS
    ): {batches: EmSyncAtomicWriteBatch[]; poisonIds: string[]} {
        const batches: EmSyncAtomicWriteBatch[] = [];
        const poisonIds: string[] = [];
        let current: EmSyncAtomicWriteBatch | undefined;

        for (const entry of entries) {
            const block = this.parseEntry(entry, keysets);
            if (!block) {
                poisonIds.push(entry.id);
                continue;
            }
            for (const piece of splitEmSyncBlock(block, maxRows)) {
                const rows = piece.rows.p_device.length;
                if (
                    current &&
                    ((maxRows > 0 &&
                        current.rows.p_device.length > 0 &&
                        current.rows.p_device.length + rows > maxRows) ||
                        hasOtherLease(current.cursors, piece.cursor))
                ) {
                    batches.push(current);
                    current = undefined;
                }
                current ??= {
                    rows: emptyRows(piece.rows.p_source),
                    cursors: [],
                    orderingKeys: [],
                    sourceIds: []
                };
                appendRows(current.rows, piece.rows);
                current.cursors.push(piece.cursor);
                current.orderingKeys.push(
                    `${piece.cursor.device}:${piece.cursor.channel}`
                );
                current.sourceIds.push(entry.id);
            }
        }
        if (current) batches.push(current);
        for (const batch of batches) {
            batch.orderingKeys = [...new Set(batch.orderingKeys)];
        }
        return {batches, poisonIds};
    }

    private parseEntry(
        entry: StreamEntry,
        keysets: EmSyncKeysets
    ): EmSyncBlock | null {
        if (!isEmSyncRecordEntry(entry.fields))
            return EmSyncCoalescer.parseBlock(entry);
        const record = decodeEmSyncRecordEntry(entry.fields);
        const keys = record ? keysets.get(record.keyset) : undefined;
        return record && keys ? this.expandRecord(record, keys) : null;
    }

    // A pushed record claims no range: its cursor never moves the bookmark itself.
    private expandRecord(
        record: EmSyncRecord,
        keys: readonly string[]
    ): EmSyncBlock {
        const rows = this.emRecordRows.buildEmStatsBatch({
            fields: measurementFields(record.phases),
            payload: {
                keys: [...keys],
                data: [
                    {
                        ts: record.ts,
                        period: record.period,
                        values: [record.values as number[]]
                    }
                ]
            },
            device: record.device,
            channel: record.channel
        });
        return {
            rows,
            cursor: {
                device: record.device,
                ...(record.organizationId
                    ? {organizationId: record.organizationId}
                    : {}),
                channel: record.channel,
                created: record.ts + record.period,
                origin: 'push',
                ...(record.fence ? {fence: record.fence} : {})
            }
        };
    }

    private static addBlock(
        chain: EmSyncWriteBatch[],
        block: EmSyncBlock,
        sourceId: string,
        maxRows: number
    ): void {
        const pieces = splitEmSyncBlock(block, maxRows);
        for (const piece of pieces)
            EmSyncCoalescer.addBlockPiece(chain, piece, sourceId, maxRows);
    }

    private static addBlockPiece(
        chain: EmSyncWriteBatch[],
        block: EmSyncBlock,
        sourceId: string,
        maxRows: number
    ): void {
        const rowCount = block.rows.p_device.length;
        const tail = chain[chain.length - 1];
        if (
            tail &&
            tail.rows.p_device.length + rowCount <= maxRows &&
            tail.cursor.fence?.leaseId === block.cursor.fence?.leaseId
        ) {
            appendRows(tail.rows, block.rows);
            tail.cursor = block.cursor; // arrival order is monotonic
            tail.sourceIds.push(sourceId);
            return;
        }
        chain.push({
            rows: cloneRows(block.rows),
            cursor: block.cursor,
            sourceIds: [sourceId]
        });
    }

    private static parseBlock(entry: StreamEntry): EmSyncBlock | null {
        const raw = entry.fields.block;
        if (typeof raw !== 'string') return null;
        let obj: unknown;
        try {
            obj = JSON.parse(raw);
        } catch {
            return null;
        }
        if (!isEmSyncBlock(obj)) return null;
        if (obj.rows.p_period !== undefined) {
            if (
                !Array.isArray(obj.rows.p_period) ||
                obj.rows.p_period.length !== obj.rows.p_ts.length
            ) {
                throw new EmSyncPeriodError();
            }
            obj.rows.p_period = obj.rows.p_period.map((period) =>
                period === null ? null : parseEmSyncPeriod(period)
            );
        }
        return obj;
    }
}
