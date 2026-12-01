import type {
    CarbonAccountingBasis,
    CarbonEmissionsScope
} from '@contracts/carbon.js';

type CarbonFactorSource =
    | 'dashboard_override'
    | 'factor_store'
    | 'deployment_default';

export interface ResolvedEmissionFactor {
    id: number | null;
    factorKgPerUnit: number;
    source: CarbonFactorSource;
    sourceReference: string;
    revision: number | null;
    accountingBasis: CarbonAccountingBasis;
    emissionsScope: CarbonEmissionsScope;
}
