import {AI_ASSISTANT_METRIC} from '../types/aiAssistantMetrics.types';

import type {
    DeviceJournalObservation,
    ResourceJournalObservation
} from '../../public/types/aiAssistant.types';
import type {
    BatchWriter,
    KindGroup,
    QueuedJournalRow,
    QueuedRowKind
} from '../types/aiAssistantEventJournal.types';

export const RETENTION_INTERVAL_MS = 60 * 60 * 1000;

// One batch per tenant at a time: keeps order on the watermark lock, one connection
export const JOURNAL_BATCH_MAX = 200;

export const JOURNAL_MAX_WRITERS = 4;

// Queue bound floor; it grows with held devices so a fleet-wide reconnect fits
export const JOURNAL_MAX_QUEUED = 20_000;

const JOURNAL_ROWS_PER_DEVICE = 5;

export const BATCH_WRITERS: {[K in QueuedRowKind]: BatchWriter<K>} = {
    device: {
        method: 'fm.fn_event_journal_append_device_batch',
        params: (organizationId, rows) => ({
            p_organization_id: organizationId,
            p_device_ids: rows.map((row) => row.deviceId),
            p_event_types: rows.map((row) => row.eventType),
            p_user_ids: rows.map((row) => row.userId ?? null),
            p_payloads: rows.map((row) => row.payload ?? {})
        }),
        droppedCounter: AI_ASSISTANT_METRIC.mcpEventJournalDeviceCaptureDropped,
        label: 'device',
        writesRowByRowWhenRefused: false,
        fenced: {
            method: 'fm.fn_event_journal_append_device_batch_fenced',
            params: (organizationId, rows, fence) => ({
                ...BATCH_WRITERS.device.params(organizationId, rows),
                p_epochs: rows.map((row) => row.fence?.epoch ?? null),
                p_leases: rows.map((row) => row.fence?.leaseId ?? null),
                ...fence
            })
        }
    },
    resource: {
        method: 'fm.fn_event_journal_append_resource_batch',
        params: (organizationId, rows) => ({
            p_organization_id: organizationId,
            p_resource_kinds: rows.map((row) => row.resourceKind),
            p_resource_ids: rows.map((row) => row.resourceId),
            p_event_types: rows.map((row) => row.eventType),
            p_user_ids: rows.map((row) => row.userId ?? null),
            p_payloads: rows.map((row) => row.payload ?? {}),
            p_deduplication_keys: rows.map(
                (row) => row.deduplicationKey ?? null
            )
        }),
        droppedCounter:
            AI_ASSISTANT_METRIC.mcpEventJournalResourceCaptureDropped,
        label: 'resource',
        writesRowByRowWhenRefused: true
    }
};

export function journalQueueBound(devices: number): number {
    return Math.max(JOURNAL_MAX_QUEUED, devices * JOURNAL_ROWS_PER_DEVICE);
}

// Kinds go out in the order their first row was queued.
export function groupByKind(batch: QueuedJournalRow[]): KindGroup[] {
    const devices: DeviceJournalObservation[] = [];
    const resources: ResourceJournalObservation[] = [];
    const order: QueuedRowKind[] = [];
    for (const entry of batch) {
        if (!order.includes(entry.kind)) order.push(entry.kind);
        if (entry.kind === 'device') devices.push(entry.row);
        else resources.push(entry.row);
    }
    return order.map(
        (kind): KindGroup =>
            kind === 'device' ? {kind, rows: devices} : {kind, rows: resources}
    );
}

export function queuedRowsOf(group: KindGroup): QueuedJournalRow[] {
    return group.kind === 'device'
        ? group.rows.map((row) => ({kind: 'device', row}))
        : group.rows.map((row) => ({kind: 'resource', row}));
}

export function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
