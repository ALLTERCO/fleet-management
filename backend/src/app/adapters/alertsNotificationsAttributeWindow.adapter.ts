import {AlertsNotificationsAttributeWindow} from '../../modules/alerts-notifications/public/ports/alertsNotifications.attributeWindow.port';
import * as AttributeWindowRepo from '../../modules/reports/application/services/analytics/attributeWindowRepo';

import type {AlertsNotificationsContributorsQuery} from '../../modules/alerts-notifications/public/types/alertsNotifications.attributeWindow.types';
import type {Contributor} from '../../types/api/analytics';

/** alerts-notifications' attribute-window port over reports' attribute window repository (not on ReportsFacade). */
export class AlertsNotificationsAttributeWindowAdapter
    implements AlertsNotificationsAttributeWindow
{
    private readonly repository =
        AttributeWindowRepo.createAttributeWindowRepo();

    public queryContributors(
        input: AlertsNotificationsContributorsQuery
    ): Promise<Contributor[]> {
        return this.repository.queryContributors(input);
    }
}
