import type {ItaliaPoolChemistryPolicy} from '@contracts/operations';
import type {ItaliaPoolRegisterRow} from '../types/energyItaliaPoolRegisterRepository.types';

export function policyOf(raw: unknown): ItaliaPoolChemistryPolicy | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const row = raw as Record<string, unknown>;
    const policy = row.policy;
    if (!policy || typeof policy !== 'object' || Array.isArray(policy)) {
        return null;
    }
    return policy as ItaliaPoolChemistryPolicy;
}

export function rowOf(raw: unknown): ItaliaPoolRegisterRow | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const row = raw as Record<string, unknown>;
    const value = row.value;
    if (typeof value !== 'number' && typeof value !== 'string') return null;
    const acceptedAt = new Date(String(row.accepted_at));
    if (Number.isNaN(acceptedAt.getTime())) return null;
    return {
        organizationId: String(row.organization_id),
        siteId: Number(row.site_id),
        poolId: String(row.pool_id),
        date: dateOnly(row.register_date),
        entry: String(row.entry),
        value,
        acceptedBy:
            row.accepted_by === null || row.accepted_by === undefined
                ? null
                : String(row.accepted_by),
        acceptedAt: acceptedAt.toISOString()
    };
}

const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

// The register reads return dates as text (20161); a Date here would carry a time zone.
function dateOnly(value: unknown): string {
    if (typeof value === 'string' && CALENDAR_DATE.test(value)) return value;
    throw new Error(
        `Expected a YYYY-MM-DD calendar date, got ${String(value)}`
    );
}
