import type {JournalRow} from '../types/aiAssistantEventJournalStore.types';
import type {JournalDbRow} from '../types/aiAssistantEventJournalStoreAi.types';

const DEFAULT_LIMIT = 100;

const MAX_LIMIT = 200;

export function boundedLimit(value: number | undefined): number {
    if (value === undefined) return DEFAULT_LIMIT;
    if (!Number.isInteger(value) || value < 1 || value > MAX_LIMIT) {
        throw new RangeError(
            `event journal limit must be between 1 and ${MAX_LIMIT}`
        );
    }
    return value;
}

export function decimalId(
    value: string | undefined,
    name: string
): string | undefined {
    if (value === undefined) return undefined;
    if (!/^(0|[1-9]\d{0,19})$/.test(value)) {
        throw new TypeError(`${name} must be a decimal event ID`);
    }
    return value;
}

export function boundedIds(
    values: string[] | undefined,
    name: string
): string[] | undefined {
    if (values === undefined) return undefined;
    if (
        values.length > 200 ||
        values.some((value) => !value || value.length > 160)
    ) {
        throw new RangeError(`${name} exceeds event journal filter limits`);
    }
    return [...new Set(values)];
}

export function mapRow(row: JournalDbRow): JournalRow {
    return {
        id: String(row.id),
        eventType: row.event_type,
        resourceKind: row.resource_kind,
        resourceId: row.resource_id,
        ...(row.job_id ? {jobId: row.job_id} : {}),
        deviceIds: row.device_ids ?? [],
        ...(row.job_kind ? {jobKind: row.job_kind} : {}),
        ...(row.user_id ? {userId: row.user_id} : {}),
        payload: row.payload ?? {},
        timestamp:
            row.occurred_at instanceof Date
                ? row.occurred_at.toISOString()
                : new Date(row.occurred_at).toISOString()
    };
}
