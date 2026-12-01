import type {
    CarbonAccountingBasis,
    CarbonEmissionsScope,
    CarbonPriceSpec
} from '@contracts/carbon.js';
import type {EnergyCommodity} from '@contracts/energy.js';

export interface CarbonResolutionRequest {
    orgId: string;
    dashboardId?: number;
    commodity: EnergyCommodity;
    billedUnit: string;
    region: string;
    accountingBasis: CarbonAccountingBasis;
    emissionsScope?: CarbonEmissionsScope;
    from: string;
    to: string;
    includeCarbonPrice?: boolean;
    carbonPriceType?: CarbonPriceSpec['priceType'];
}
