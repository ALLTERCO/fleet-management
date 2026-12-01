// What alerts-notifications' email asset handlers ask places-dashboards: issue
// an upload ticket. Not a Nest token: app wiring fills alerts-notifications'
// internal slot with it before boot.
import type {Caller} from '../../../../platform/rpc/Caller';
import type {AlertsNotificationsUploadTicketResponse} from '../types/alertsNotifications.uploadTicket.types';

/** Issues upload tickets for alerts-notifications' uploads. */
export abstract class AlertsNotificationsUploadTicket {
    /** Issues an email_asset upload ticket owned by the RPC sender; resolves to the RPC response body. */
    public abstract issueEmailAssetUploadTicket(
        sender: Caller
    ): Promise<AlertsNotificationsUploadTicketResponse>;
}
