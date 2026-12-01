import type {EnergyIncompleteRange} from '../../../../types/api/energy';

/** The billing period a cost budget spend covers. */
export interface AlertsNotificationsCostBudgetPeriod {
    from: Date;
    to: Date;
}

/** The part of a cost budget rule's config the spend read needs. */
export interface AlertsNotificationsCostBudgetSpendConfig {
    currency: string;
    billingDay: number;
    timeZone: string;
}

/** Recorded import-energy spend of one device in the current billing period. */
export interface AlertsNotificationsCostBudgetSpend {
    actualCost: number;
    currency: string;
    period: AlertsNotificationsCostBudgetPeriod;
    /** Open gaps in the period, capped; the spend misses their energy. */
    incompleteRanges: EnergyIncompleteRange[];
    /** All open gaps in the period, including any beyond the cap. */
    incompleteRangeCount: number;
}
