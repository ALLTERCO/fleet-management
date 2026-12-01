import type {BaselineExclusionRow} from '../types/energyBaselineExclusionRepository.types';

export function asRecord(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('baseline exclusion function returned an invalid row');
    }
    return value as Record<string, unknown>;
}

export function mapRow(row: Record<string, unknown>): BaselineExclusionRow {
    return {
        id: Number(row.id),
        organization_id: String(row.organization_id),
        from_day: String(row.from_day),
        to_day: String(row.to_day),
        reason: String(row.reason),
        created_by:
            row.created_by === null || row.created_by === undefined
                ? null
                : String(row.created_by),
        created_at: isoTimestamp(row.created_at)
    };
}

function isoTimestamp(value: unknown): string {
    const parsed = new Date(String(value));
    if (Number.isNaN(parsed.getTime())) {
        throw new Error(
            'baseline exclusion function returned an invalid timestamp'
        );
    }
    return parsed.toISOString();
}
