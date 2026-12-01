import type {
    CarbonAccountingBasis,
    CarbonEmissionsScope,
    CarbonPriceSpec,
    CarbonPriceType
} from '@contracts/carbon.js';
import type {EnergyCommodity} from '@contracts/energy.js';

export interface EmissionFactorRow {
    id: number | string;
    commodity: EnergyCommodity;
    billed_unit: string;
    region: string;
    accounting_basis: CarbonAccountingBasis;
    emissions_scope: CarbonEmissionsScope;
    factor_kg_per_unit: number | string;
    effective_from: string | Date;
    effective_to: string | Date | null;
    source_reference: string;
    revision: number;
}

export interface CarbonPriceRow {
    id: number | string;
    name: string;
    price_type: CarbonPriceType;
    applies_to_scope: CarbonPriceSpec['appliesToScope'];
    currency: string;
    amount_per_tonne: number | string;
    effective_from: string | Date;
    effective_to: string | Date | null;
    source_reference: string;
    revision: number;
}

export interface CarbonListSelector {
    limit?: number;
    beforeId?: number;
}

export interface CarbonListPage<T> {
    items: T[];
    nextBeforeId: number | null;
}
