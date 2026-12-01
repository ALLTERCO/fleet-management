/** The dashboard's own carbon settings; each is null when the dashboard sets none. */
export interface EnergyDashboardCarbonOverrides {
    readonly lbmGPerKWh: number | null;
    readonly mbmGPerKWh: number | null;
    readonly budgetKg: number | null;
}
