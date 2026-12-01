import type {
    BillIdentity,
    BillListParams,
    BillSetParams
} from '@contracts/bill';
import type {
    BillActual,
    BillActualEntry,
    BillRow
} from '../types/energyBillActualsRepositoryRepositories.types';

const BARE_DATE = /^\d{4}-\d{2}-\d{2}$/;

// Local date of a window endpoint in `timezone`; UTC matching would shift windows
export function billPeriodDate(value: string, timezone: string | null): string {
    if (BARE_DATE.test(value)) return value;
    const instant = new Date(value);
    if (Number.isNaN(instant.getTime())) return value.slice(0, 10);
    try {
        return new Intl.DateTimeFormat('en-CA', {
            timeZone: timezone ?? 'UTC',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
        }).format(instant);
    } catch {
        return instant.toISOString().slice(0, 10);
    }
}

export function identityEvidenceMismatches(
    bill: BillActual,
    evidence: BillIdentity
): string[] {
    const mismatches: string[] = [];
    for (const field of [
        'utilityAccountId',
        'meterIdentifier',
        'servicePointIdentifier'
    ] as const) {
        if (evidence[field] !== undefined && evidence[field] !== bill[field]) {
            mismatches.push(field);
        }
    }
    return mismatches;
}

// Must be a real date: the param regex allows 2026-13-40, which Postgres rejects as a 500
export function isRealCalendarDate(value: string): boolean {
    const d = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function toEntry(row: BillRow): BillActualEntry {
    return {
        id: Number(row.id),
        periodStart: asDate(row.period_start),
        periodEnd: asDate(row.period_end),
        actualCost: Number(row.actual_cost),
        currency: row.currency,
        utilityAccountId: row.utility_account_id ?? null,
        meterIdentifier: row.meter_identifier ?? null,
        servicePointIdentifier: row.service_point_identifier ?? null
    };
}

export function toActual(row: BillRow): BillActual {
    const {id: _, ...actual} = toEntry(row);
    return actual;
}

// RETURN_COLUMNS selects dates as text; a Date here would carry a time zone.
function asDate(value: unknown): string {
    if (typeof value === 'string' && BARE_DATE.test(value)) return value;
    throw new Error(
        `Expected a YYYY-MM-DD calendar date, got ${String(value)}`
    );
}

export function billListRangeError(range: BillListParams): string | null {
    for (const [name, value] of [
        ['from', range.from],
        ['to', range.to],
        ['cursor.periodStart', range.cursor?.periodStart]
    ] as const) {
        if (value !== undefined && !isRealCalendarDate(value)) {
            return `${name} must be a real calendar date`;
        }
    }
    if (range.from && range.to && range.to < range.from) {
        return 'to must be on or after from';
    }
    return null;
}

export function assertUniqueBillImportIdentities(
    bills: readonly BillSetParams[]
): void {
    const seen = new Set<string>();
    for (const bill of bills) {
        const key = [
            bill.periodStart,
            bill.periodEnd,
            bill.utilityAccountId ?? '',
            bill.meterIdentifier ?? '',
            bill.servicePointIdentifier ?? ''
        ].join('\u0000');
        if (seen.has(key)) {
            throw new Error(
                'bills contains the same period and utility identity more than once'
            );
        }
        seen.add(key);
    }
}

export function appendIdentityClauses(
    params: unknown[],
    identity: BillIdentity
): string {
    const clauses: string[] = [];
    for (const [column, value] of [
        ['utility_account_id', identity.utilityAccountId],
        ['meter_identifier', identity.meterIdentifier],
        ['service_point_identifier', identity.servicePointIdentifier]
    ] as const) {
        if (value === undefined) continue;
        params.push(value);
        clauses.push(`${column} = $${params.length}`);
    }
    return clauses.length > 0 ? `AND ${clauses.join(' AND ')}` : '';
}
