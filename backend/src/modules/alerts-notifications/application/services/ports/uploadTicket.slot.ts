// The slot behind alerts-notifications' upload-ticket port; app wiring fills it before boot.
import type {Caller} from '../../../../../platform/rpc/Caller';
import type {AlertsNotificationsUploadTicket} from '../../../public/ports/alertsNotifications.uploadTicket.port';
import type {AlertsNotificationsUploadTicketResponse} from '../../../public/types/alertsNotifications.uploadTicket.types';

const NOT_WIRED = 'Alerts-notifications upload ticket port is not wired';

// One slot, filled by app wiring before boot.
const slot: {uploadTicket?: AlertsNotificationsUploadTicket} = {};

export function setAlertsNotificationsUploadTicket(
    uploadTicket: AlertsNotificationsUploadTicket | undefined
): void {
    slot.uploadTicket = uploadTicket;
}

/** Issues an email_asset upload ticket for the sender; rejects while unset. */
export function issueEmailAssetUploadTicket(
    sender: Caller
): Promise<AlertsNotificationsUploadTicketResponse> {
    return slot.uploadTicket
        ? slot.uploadTicket.issueEmailAssetUploadTicket(sender)
        : Promise.reject(new Error(NOT_WIRED));
}
