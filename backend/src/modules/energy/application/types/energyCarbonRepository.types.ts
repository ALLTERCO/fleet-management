import type {
    CarbonAccountingBasis,
    CarbonEmissionsScope
} from '@contracts/carbon.js';
import type {EnergyCommodity} from '@contracts/energy.js';

export type CarbonDbCaller = (
    method: string,
    params: Record<string, unknown>
) => Promise<{rows: unknown[]} | null | undefined>;

export interface EmissionFactorOverlapSelector {
    commodity: EnergyCommodity;
    billedUnit: string;
    regions: readonly string[];
    accountingBasis: CarbonAccountingBasis;
    emissionsScope: CarbonEmissionsScope;
    from: string;
    to: string;
}
