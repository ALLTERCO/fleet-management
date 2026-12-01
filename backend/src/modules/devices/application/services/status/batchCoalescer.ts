// Concatenates multiple status_push_queue payloads into a single PG batch.

import {toEpochSecondsMs} from '../../../../../platform/shared/utils/epochSeconds';
import {isDeviceFence} from '../ports/deviceFence.slot';

import type {StreamEntry} from '../../../../../platform/redis/RedisStream';
import type {
    StatusBatch,
    StatusBatchReceipt,
    StatusSourceDevice
} from '../../../public/types/devices.batchCoalescer.types';

export function statusChunkId(
    receipt: StatusBatchReceipt,
    row: number
): string {
    return `${receipt.batchId}.${receipt.firstChunk + Math.floor(row / receipt.chunkRows)}`;
}

export interface CoalescedBatch {
    batch: StatusBatch;
    sourceIds: string[];
    /** Receipt id per row; entries without a batch id use their stream id. */
    rowBatchIds: string[];
    sourceDevices: StatusSourceDevice[];
    legacySourceMetadata: boolean;
}

export interface CoalesceResult {
    batches: CoalescedBatch[];
    poisonIds: string[];
}

export function statusBatchTimestampToIso(seconds: number): string | null {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return null;
    const date = new Date(seconds * 1000);
    if (Number.isNaN(date.getTime())) return null;
    return date.toISOString();
}

const COLUMN_KEYS: ReadonlyArray<keyof StatusBatch> = [
    'p_ts',
    'p_id',
    'p_field',
    'p_field_group',
    'p_value',
    'p_prev_value'
];

export function coalesceStatusBatches(
    entries: ReadonlyArray<StreamEntry>,
    maxRows: number
): CoalesceResult {
    if (entries.length === 0) return {batches: [], poisonIds: []};
    const batches: CoalescedBatch[] = [];
    const poisonIds: string[] = [];
    let current = emptyBatch();
    let currentIds: string[] = [];
    let currentRowBatchIds: string[] = [];
    let currentSources = new Map<number, StatusSourceDevice>();
    let conflictingSourceIds = new Set<number>();
    let legacySourceMetadata = false;
    for (const entry of entries) {
        const parsed = parseEntry(entry);
        if (parsed === null) {
            poisonIds.push(entry.id);
            continue;
        }
        if (
            current.p_ts.length + parsed.batch.p_ts.length > maxRows ||
            hasOtherLease(currentSources, parsed.sourceDevices)
        ) {
            if (current.p_ts.length > 0) {
                batches.push({
                    batch: current,
                    sourceIds: currentIds,
                    rowBatchIds: currentRowBatchIds,
                    sourceDevices: [...currentSources.values()],
                    legacySourceMetadata
                });
                current = emptyBatch();
                currentIds = [];
                currentRowBatchIds = [];
                currentSources = new Map();
                conflictingSourceIds = new Set();
                legacySourceMetadata = false;
            }
        }
        appendBatch(current, parsed.batch);
        for (let i = 0; i < parsed.batch.p_ts.length; i++) {
            currentRowBatchIds.push(
                parsed.rowBatchIds?.[i] ||
                    (parsed.receipt
                        ? statusChunkId(parsed.receipt, i)
                        : entry.id)
            );
        }
        legacySourceMetadata ||=
            mergeSources(
                currentSources,
                conflictingSourceIds,
                parsed.sourceDevices
            ) > 0;
        legacySourceMetadata ||= parsed.legacySourceMetadata;
        currentIds.push(entry.id);
    }
    if (current.p_ts.length > 0) {
        batches.push({
            batch: current,
            sourceIds: currentIds,
            rowBatchIds: currentRowBatchIds,
            sourceDevices: [...currentSources.values()],
            legacySourceMetadata
        });
    }
    return {batches, poisonIds};
}

// One fence entry per device per write, so two connections' rows never share one.
function hasOtherLease(
    current: ReadonlyMap<number, StatusSourceDevice>,
    sources: readonly StatusSourceDevice[]
): boolean {
    return sources.some((source) => {
        const held = current.get(source.deviceListId)?.fence?.leaseId;
        return (
            (held !== undefined && held !== source.fence?.leaseId) ||
            (current.has(source.deviceListId) &&
                current.get(source.deviceListId)?.organizationId !==
                    source.organizationId)
        );
    });
}

function emptyBatch(): StatusBatch {
    return {
        p_ts: [],
        p_id: [],
        p_field: [],
        p_field_group: [],
        p_value: [],
        p_prev_value: []
    };
}

interface ParsedStatusEntry {
    batch: StatusBatch;
    sourceDevices: StatusSourceDevice[];
    legacySourceMetadata: boolean;
    receipt: StatusBatchReceipt | null;
    rowBatchIds?: string[];
}

function parseEntry(entry: StreamEntry): ParsedStatusEntry | null {
    const raw = entry.fields.batch;
    if (typeof raw !== 'string') return null;
    try {
        const obj = JSON.parse(raw);
        if (!isStatusBatch(obj)) return null;
        const receipt = parseReceipt(entry.fields);
        if (receipt === undefined) return null;
        const sourceDevices = parseSourceDevices(entry.fields.sourceDevices);
        return {
            receipt,
            rowBatchIds: entry.fields.rowBatchIds
                ? JSON.parse(entry.fields.rowBatchIds)
                : undefined,
            batch: {
                ...obj,
                p_ts: obj.p_ts.map((seconds) => toEpochSecondsMs(seconds, 0))
            },
            sourceDevices: sourceDevices ?? [],
            legacySourceMetadata: false
        };
    } catch {
        return null;
    }
}

// null: written before receipts existed; undefined: malformed, so poison.
function parseReceipt(
    fields: Record<string, string>
): StatusBatchReceipt | null | undefined {
    if (fields.batchId === undefined) return null;
    const firstChunk = Number(fields.firstChunk);
    const chunkRows = Number(fields.chunkRows);
    if (
        fields.batchId.length === 0 ||
        fields.batchId.length > 64 ||
        !Number.isSafeInteger(firstChunk) ||
        firstChunk < 0 ||
        !Number.isSafeInteger(chunkRows) ||
        chunkRows <= 0
    ) {
        return undefined;
    }
    return {batchId: fields.batchId, firstChunk, chunkRows};
}

function parseSourceDevices(
    raw: string | undefined
): StatusSourceDevice[] | null {
    if (raw === undefined) return null;
    try {
        const parsed: unknown = JSON.parse(raw);
        if (!Array.isArray(parsed) || !parsed.every(isStatusSourceDevice)) {
            return null;
        }
        return parsed;
    } catch {
        return null;
    }
}

function isStatusSourceDevice(value: unknown): value is StatusSourceDevice {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return false;
    }
    const source = value as Partial<StatusSourceDevice>;
    return (
        (source.fence === undefined || isDeviceFence(source.fence)) &&
        Number.isInteger(source.deviceListId) &&
        typeof source.externalId === 'string' &&
        source.externalId.length > 0 &&
        typeof source.organizationId === 'string' &&
        source.organizationId.length > 0
    );
}

function mergeSources(
    target: Map<number, StatusSourceDevice>,
    conflicts: Set<number>,
    sources: readonly StatusSourceDevice[]
): number {
    let conflictCount = 0;
    for (const source of sources) {
        if (conflicts.has(source.deviceListId)) continue;
        const current = target.get(source.deviceListId);
        if (
            current &&
            (current.externalId !== source.externalId ||
                current.organizationId !== source.organizationId ||
                current.fence?.leaseId !== source.fence?.leaseId)
        ) {
            // A device-list identity is immutable. Conflicting stream metadata
            // is not trusted; remove it so the bounded PostgreSQL compatibility
            // resolver restores the authoritative identity without dropping the
            // status rows.
            target.delete(source.deviceListId);
            conflicts.add(source.deviceListId);
            conflictCount++;
            continue;
        }
        target.set(source.deviceListId, source);
    }
    return conflictCount;
}

function appendBatch(into: StatusBatch, from: StatusBatch): void {
    for (const key of COLUMN_KEYS) {
        const target = into[key] as unknown as unknown[];
        const source = from[key] as unknown as unknown[];
        for (const v of source) target.push(v);
    }
}

function isStatusBatch(value: unknown): value is StatusBatch {
    if (typeof value !== 'object' || value === null) return false;
    const b = value as Partial<StatusBatch>;
    const timestamps = b.p_ts;
    if (!Array.isArray(timestamps)) return false;
    const len = timestamps.length;
    for (const key of COLUMN_KEYS) {
        const arr = b[key];
        if (!Array.isArray(arr) || arr.length !== len) return false;
    }
    return timestamps.every(
        (seconds) => typeof seconds === 'number' && Number.isFinite(seconds)
    );
}
