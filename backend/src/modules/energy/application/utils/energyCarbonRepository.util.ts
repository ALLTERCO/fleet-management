import type {CarbonPriceSpec, EmissionFactorSpec} from '@contracts/carbon.js';
import type {
    CarbonListPage,
    CarbonListSelector,
    CarbonPriceRow,
    EmissionFactorRow
} from '../types/energyCarbonRepositoryRepositories.types';

const DEFAULT_LIST_LIMIT = 100;

export function listLimit(selector: CarbonListSelector): number {
    const requested = selector.limit ?? DEFAULT_LIST_LIMIT;
    return Number.isInteger(requested) && requested > 0
        ? Math.min(requested, DEFAULT_LIST_LIMIT)
        : DEFAULT_LIST_LIMIT;
}

export function page<T extends {id: number}>(
    rows: T[],
    limit: number
): CarbonListPage<T> {
    const items = rows.slice(0, limit);
    return {
        items,
        nextBeforeId:
            rows.length > limit && items.length > 0
                ? items[items.length - 1]!.id
                : null
    };
}

function iso(value: string | Date): string {
    return value instanceof Date ? value.toISOString() : value;
}

export function mapFactor(
    row: EmissionFactorRow
): Required<EmissionFactorSpec> {
    return {
        id: Number(row.id),
        commodity: row.commodity,
        billedUnit: row.billed_unit,
        region: row.region,
        accountingBasis: row.accounting_basis,
        emissionsScope: row.emissions_scope,
        factorKgPerUnit: Number(row.factor_kg_per_unit),
        effectiveFrom: iso(row.effective_from),
        effectiveTo: row.effective_to === null ? null : iso(row.effective_to),
        sourceReference: row.source_reference,
        revision: row.revision
    };
}

export function mapPrice(row: CarbonPriceRow): Required<CarbonPriceSpec> {
    return {
        id: Number(row.id),
        name: row.name,
        priceType: row.price_type,
        appliesToScope: row.applies_to_scope,
        currency: row.currency,
        amountPerTonne: Number(row.amount_per_tonne),
        effectiveFrom: iso(row.effective_from),
        effectiveTo: row.effective_to === null ? null : iso(row.effective_to),
        sourceReference: row.source_reference,
        revision: row.revision
    };
}
