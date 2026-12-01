// The slot behind alerts-notifications' cost-budget-spend port; app wiring fills it before boot.
import type {AlertsNotificationsCostBudgetSpendReader} from '../../../public/ports/alertsNotifications.costBudgetSpend.port';
import type {
    AlertsNotificationsCostBudgetSpend,
    AlertsNotificationsCostBudgetSpendConfig
} from '../../../public/types/alertsNotifications.costBudgetSpend.types';

const NOT_WIRED = 'Alerts-notifications cost budget spend port is not wired';

// One slot, filled by app wiring before boot.
const slot: {reader?: AlertsNotificationsCostBudgetSpendReader} = {};

export function setAlertsNotificationsCostBudgetSpend(
    reader: AlertsNotificationsCostBudgetSpendReader | undefined
): void {
    slot.reader = reader;
}

/** A device's recorded import spend in the current billing period, or null; rejects while unset. */
export function readCostBudgetSpend(
    organizationId: string,
    device: {id: number; shellyID: string},
    now: Date,
    config: AlertsNotificationsCostBudgetSpendConfig
): Promise<AlertsNotificationsCostBudgetSpend | null> {
    return slot.reader
        ? slot.reader.readCostBudgetSpend(organizationId, device, now, config)
        : Promise.reject(new Error(NOT_WIRED));
}
