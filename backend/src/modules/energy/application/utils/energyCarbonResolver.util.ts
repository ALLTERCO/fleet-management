import type {EnergyDashboardCarbonOverrides} from '../../public/types/energy.dashboardCarbon.types';
import type {ResolvedEmissionFactor} from '../types/energyCarbonAccounting.types';
import type {CarbonResolutionRequest} from '../types/energyCarbonResolver.types';

export function dashboardOverride(
    request: CarbonResolutionRequest,
    overrides: EnergyDashboardCarbonOverrides
): ResolvedEmissionFactor | null {
    if (request.commodity !== 'electricity' || request.billedUnit !== 'kWh') {
        return null;
    }
    const gPerKWh =
        request.accountingBasis === 'location_based'
            ? overrides.lbmGPerKWh
            : request.accountingBasis === 'market_based'
              ? overrides.mbmGPerKWh
              : null;
    if (gPerKWh === null) return null;
    return {
        id: null,
        factorKgPerUnit: gPerKWh / 1000,
        source: 'dashboard_override',
        sourceReference: `dashboard:${request.dashboardId}`,
        revision: null,
        accountingBasis: request.accountingBasis,
        emissionsScope: 'scope2'
    };
}
