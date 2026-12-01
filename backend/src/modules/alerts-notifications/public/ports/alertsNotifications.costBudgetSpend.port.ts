// What alerts-notifications' cost budget rule asks energy: a device's recorded
// import spend in the current billing period. Not a Nest token: app wiring
// fills alerts-notifications' internal slot with it before boot.
import type {
    AlertsNotificationsCostBudgetSpend,
    AlertsNotificationsCostBudgetSpendConfig
} from '../types/alertsNotifications.costBudgetSpend.types';

/** The cost budget spend reading the rule sweep forwards to. */
export abstract class AlertsNotificationsCostBudgetSpendReader {
    /** A device's recorded import spend in the current billing period, or null when unpriced. */
    public abstract readCostBudgetSpend(
        organizationId: string,
        device: {id: number; shellyID: string},
        now: Date,
        config: AlertsNotificationsCostBudgetSpendConfig
    ): Promise<AlertsNotificationsCostBudgetSpend | null>;
}
