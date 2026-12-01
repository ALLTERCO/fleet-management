// Shapes of alerts-notifications' upload-ticket port.

/** The RPC response body for an issued upload ticket. */
export interface AlertsNotificationsUploadTicketResponse {
    uploadTicket: string;
    expiresAt: string;
}
