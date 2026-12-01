// Types other modules see from eventDistributor (TARGET 6.4).

export interface ReportAnomalyPayload {
    readonly kind:
        | 'always_on_spike'
        | 'data_quality_low'
        | 'carbon_budget_breach';
    readonly severity: 'info' | 'warning' | 'critical';
    readonly title: string;
    readonly detail: string;
    readonly value: number;
    readonly threshold: number;
    readonly dashboardId?: number;
}
