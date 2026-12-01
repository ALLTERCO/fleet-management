// Reads bill_actuals to reconcile computed cost against the real bill; org-scoped

import {queryRows} from '@platform/database/PostgresProvider';

import {
    appendIdentityClauses,
    assertUniqueBillImportIdentities,
    billListRangeError,
    billPeriodDate,
    identityEvidenceMismatches,
    toActual,
    toEntry
} from '../../application/utils/energyBillActualsRepository.util';

import type {
    BillIdentity,
    BillListCursor,
    BillListParams,
    BillReconciliationSelector,
    BillSetParams
} from '@contracts/bill';
import type {BillActualsRepositoryDeps} from '../../application/types/energyBillActualsRepository.types';
import type {
    BillActual,
    BillActualEntry,
    BillRow
} from '../../application/types/energyBillActualsRepositoryRepositories.types';

const defaultDeps: BillActualsRepositoryDeps = {
    queryRows: queryRows
};
const DEFAULT_LIST_LIMIT = 50;
const MAX_LIST_LIMIT = 200;

// Bill exactly aligned to the window, or null; a wider bill gives a false variance
export async function getBillActual(
    organizationId: string,
    from: string,
    to: string,
    timezone: string | null,
    identity: BillIdentity = {},
    deps: BillActualsRepositoryDeps = defaultDeps
): Promise<BillActual | null> {
    const resolved = await resolveBillActual(
        organizationId,
        from,
        to,
        timezone,
        identity,
        deps
    );
    if (resolved.status === 'ambiguous') {
        throw new BillActualAmbiguityError(resolved.matchCount);
    }
    return resolved.status === 'matched' ? resolved.bill : null;
}

type BillActualResolution =
    | {status: 'matched'; bill: BillActual}
    | {status: 'not_found'}
    | {status: 'ambiguous'; matchCount: number}
    | {status: 'evidence_mismatch'; fields: string[]};

export class BillActualAmbiguityError extends Error {
    constructor(readonly matchCount: number) {
        super(
            `Recorded bill selection matched ${matchCount} utility accounts or meters.`
        );
        this.name = 'BillActualAmbiguityError';
    }
}

export async function resolveBillActual(
    organizationId: string,
    from: string,
    to: string,
    timezone: string | null,
    identity: BillIdentity = {},
    deps: BillActualsRepositoryDeps = defaultDeps
): Promise<BillActualResolution> {
    const params: unknown[] = [
        organizationId,
        billPeriodDate(from, timezone),
        billPeriodDate(to, timezone)
    ];
    const identityClauses = appendIdentityClauses(params, identity);
    const rows = await deps.queryRows<BillRow>(
        `SELECT ${RETURN_COLUMNS}
           FROM organization.bill_actuals
          WHERE organization_id = $1
             AND period_start = $2::date AND period_end = $3::date
             ${identityClauses}
           ORDER BY id
           LIMIT 2`,
        params
    );
    if (rows.length === 0) return {status: 'not_found'};
    if (rows.length > 1) return {status: 'ambiguous', matchCount: rows.length};
    return {status: 'matched', bill: toActual(rows[0])};
}

/** billId resolves with org and period in one SQL predicate; other fields are verified */
export async function resolveBillActualForReport(
    organizationId: string,
    from: string,
    to: string,
    timezone: string | null,
    selector: BillReconciliationSelector = {},
    deps: BillActualsRepositoryDeps = defaultDeps
): Promise<BillActualResolution> {
    if (selector.billId === undefined) {
        return resolveBillActual(
            organizationId,
            from,
            to,
            timezone,
            selector,
            deps
        );
    }
    const rows = await deps.queryRows<BillRow>(
        `SELECT ${RETURN_COLUMNS}
           FROM organization.bill_actuals
          WHERE organization_id = $1
            AND id = $2
            AND period_start = $3::date
            AND period_end = $4::date
          LIMIT 1`,
        [
            organizationId,
            selector.billId,
            billPeriodDate(from, timezone),
            billPeriodDate(to, timezone)
        ]
    );
    if (!rows[0]) return {status: 'not_found'};
    const bill = toActual(rows[0]);
    const mismatches = identityEvidenceMismatches(bill, selector);
    if (mismatches.length > 0) {
        return {status: 'evidence_mismatch', fields: mismatches};
    }
    return {status: 'matched', bill};
}

interface BillActualPage {
    bills: BillActualEntry[];
    nextCursor: BillListCursor | null;
}

const STORED_COLUMNS =
    'id, period_start, period_end, actual_cost, currency, utility_account_id, meter_identifier, service_point_identifier';
// Calendar dates leave SQL as text so node-pg never parses them to local midnight.
const RETURN_COLUMNS =
    "id, to_char(period_start, 'YYYY-MM-DD') AS period_start, to_char(period_end, 'YYYY-MM-DD') AS period_end, actual_cost, currency, utility_account_id, meter_identifier, service_point_identifier";

// Upserts on (org, period_start, period_end); ensures the org profile first (FK)
export async function setBillActual(
    organizationId: string,
    params: BillSetParams,
    deps: BillActualsRepositoryDeps = defaultDeps
): Promise<BillActualEntry> {
    await deps.queryRows('SELECT organization.fn_profile_ensure($1)', [
        organizationId
    ]);
    const rows = await deps.queryRows<BillRow>(
        `INSERT INTO organization.bill_actuals
            (organization_id, period_start, period_end, actual_cost, currency,
             utility_account_id, meter_identifier, service_point_identifier)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (organization_id, period_start, period_end,
                      (COALESCE(utility_account_id, '')),
                      (COALESCE(meter_identifier, '')),
                      (COALESCE(service_point_identifier, ''))) DO UPDATE
            SET actual_cost = EXCLUDED.actual_cost,
                currency = EXCLUDED.currency,
                updated_at = now()
         RETURNING ${RETURN_COLUMNS}`,
        [
            organizationId,
            params.periodStart,
            params.periodEnd,
            params.actualCost,
            params.currency,
            params.utilityAccountId ?? null,
            params.meterIdentifier ?? null,
            params.servicePointIdentifier ?? null
        ]
    );
    return toEntry(rows[0]);
}

// Recorded bills for an org, newest first, optionally within [from, to].
export async function listBillActuals(
    organizationId: string,
    range: BillListParams,
    deps: BillActualsRepositoryDeps = defaultDeps
): Promise<BillActualPage> {
    const rangeError = billListRangeError(range);
    if (rangeError) throw new Error(rangeError);
    const params: unknown[] = [organizationId];
    const clauses = ['organization_id = $1'];
    if (range.from) {
        params.push(range.from);
        clauses.push(`period_end >= $${params.length}::date`);
    }
    if (range.to) {
        params.push(range.to);
        clauses.push(`period_start <= $${params.length}::date`);
    }
    const identityClauses = appendIdentityClauses(params, range);
    if (identityClauses)
        clauses.push(identityClauses.trim().replace(/^AND /, ''));
    if (range.cursor) {
        params.push(range.cursor.periodStart, range.cursor.id);
        clauses.push(
            `(period_start, id) < ($${params.length - 1}::date, $${params.length}::bigint)`
        );
    }
    const limit = Math.min(
        MAX_LIST_LIMIT,
        Math.max(1, range.limit ?? DEFAULT_LIST_LIMIT)
    );
    params.push(limit + 1);
    // The qualified ORDER BY sorts on the DATE column, not its text alias.
    const rows = await deps.queryRows<BillRow>(
        `SELECT ${RETURN_COLUMNS} FROM organization.bill_actuals
          WHERE ${clauses.join(' AND ')}
          ORDER BY bill_actuals.period_start DESC, id DESC
          LIMIT $${params.length}`,
        params
    );
    const overflow = rows.length > limit;
    const bills = rows.slice(0, limit).map(toEntry);
    const tail = bills.at(-1);
    return {
        bills,
        nextCursor:
            overflow && tail
                ? {periodStart: tail.periodStart, id: tail.id}
                : null
    };
}

export async function importBillActuals(
    organizationId: string,
    bills: readonly BillSetParams[],
    deps: BillActualsRepositoryDeps = defaultDeps
): Promise<BillActualEntry[]> {
    assertUniqueBillImportIdentities(bills);
    await deps.queryRows('SELECT organization.fn_profile_ensure($1)', [
        organizationId
    ]);
    const rows = await deps.queryRows<BillRow & {ordinality: number}>(
        `WITH input AS MATERIALIZED (
             SELECT item, ordinality
               FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS batch(item, ordinality)
         ), upserted AS (
             INSERT INTO organization.bill_actuals
                 (organization_id, period_start, period_end, actual_cost, currency,
                  utility_account_id, meter_identifier, service_point_identifier)
             SELECT $1,
                    (item->>'periodStart')::date,
                    (item->>'periodEnd')::date,
                    (item->>'actualCost')::numeric,
                    item->>'currency',
                    item->>'utilityAccountId',
                    item->>'meterIdentifier',
                    item->>'servicePointIdentifier'
               FROM input
             ON CONFLICT (organization_id, period_start, period_end,
                          (COALESCE(utility_account_id, '')),
                          (COALESCE(meter_identifier, '')),
                          (COALESCE(service_point_identifier, ''))) DO UPDATE
                 SET actual_cost = EXCLUDED.actual_cost,
                     currency = EXCLUDED.currency,
                     updated_at = now()
             RETURNING ${STORED_COLUMNS}
         )
         SELECT ${RETURN_COLUMNS}, input.ordinality
           FROM input
           JOIN upserted saved
             ON saved.period_start = (input.item->>'periodStart')::date
            AND saved.period_end = (input.item->>'periodEnd')::date
            AND saved.utility_account_id IS NOT DISTINCT FROM input.item->>'utilityAccountId'
            AND saved.meter_identifier IS NOT DISTINCT FROM input.item->>'meterIdentifier'
            AND saved.service_point_identifier IS NOT DISTINCT FROM input.item->>'servicePointIdentifier'
          ORDER BY input.ordinality`,
        [organizationId, JSON.stringify(bills)]
    );
    return rows.map(toEntry);
}

export async function deleteBillActual(
    organizationId: string,
    id: number,
    deps: BillActualsRepositoryDeps = defaultDeps
): Promise<boolean> {
    const rows = await deps.queryRows<{id: number}>(
        `DELETE FROM organization.bill_actuals
          WHERE id = $1 AND organization_id = $2 RETURNING id`,
        [id, organizationId]
    );
    return rows.length > 0;
}
