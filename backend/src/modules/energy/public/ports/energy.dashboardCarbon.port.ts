// Port for carbon resolvers to read a dashboard's emission factors and CO2 budget
import type {EnergyDashboardCarbonOverrides} from '../types/energy.dashboardCarbon.types';

/** The dashboard carbon settings energy reads through reports. */
export abstract class EnergyDashboardCarbon {
    /** Explicit dashboard values only; all null when the dashboard is unset or not the org's. */
    public abstract loadDashboardOverrides(
        dashboardId: number | null | undefined,
        orgId: string
    ): Promise<EnergyDashboardCarbonOverrides>;
}
