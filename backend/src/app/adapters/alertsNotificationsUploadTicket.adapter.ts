import {AlertsNotificationsUploadTicket} from '../../modules/alerts-notifications/public/ports/alertsNotifications.uploadTicket.port';
import {PlacesDashboardsFacade} from '../../modules/places-dashboards/public/facade/placesDashboards.facade';

import type {AlertsNotificationsUploadTicketResponse} from '../../modules/alerts-notifications/public/types/alertsNotifications.uploadTicket.types';
import type {Caller} from '../../platform/rpc/Caller';

/** alerts-notifications' upload-ticket port over places-dashboards' facade. */
export class AlertsNotificationsUploadTicketAdapter
    implements AlertsNotificationsUploadTicket
{
    public constructor(
        private readonly placesDashboards: () => Promise<PlacesDashboardsFacade>
    ) {}

    public async issueEmailAssetUploadTicket(
        sender: Caller
    ): Promise<AlertsNotificationsUploadTicketResponse> {
        const placesDashboards = await this.placesDashboards();
        return placesDashboards.uploadTicketResponse(
            await placesDashboards.issueUploadTicket({
                kind: 'email_asset',
                user: placesDashboards.uploadTicketUserFromSender(sender)
            })
        );
    }
}
