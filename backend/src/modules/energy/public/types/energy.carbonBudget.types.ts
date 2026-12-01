// Types other modules see from carbonBudget (TARGET 6.4).

export interface CarbonBudgetStatus {
    readonly hasBudget: boolean;
    readonly projectedKg: number;
    readonly budgetKg: number;
    readonly overBudget: boolean;
    readonly overshootPct: number;
}
