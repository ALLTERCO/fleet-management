import {AlertsNotificationsCostBudgetSpendReader} from '../../modules/alerts-notifications/public/ports/alertsNotifications.costBudgetSpend.port';
import {EnergyFacade} from '../../modules/energy/public/facade/energy.facade';

import type {
    AlertsNotificationsCostBudgetSpend,
    AlertsNotificationsCostBudgetSpendConfig
} from '../../modules/alerts-notifications/public/types/alertsNotifications.costBudgetSpend.types';

/** alerts-notifications' cost-budget-spend port over energy's facade. */
export class AlertsNotificationsCostBudgetSpendAdapter
    implements AlertsNotificationsCostBudgetSpendReader
{
    public constructor(private readonly energy: () => Promise<EnergyFacade>) {}

    public async readCostBudgetSpend(
        organizationId: string,
        device: {id: number; shellyID: string},
        now: Date,
        config: AlertsNotificationsCostBudgetSpendConfig
    ): Promise<AlertsNotificationsCostBudgetSpend | null> {
        const energy = await this.energy();
        return energy.readCostBudgetSpend(organizationId, device, now, config);
    }
}
