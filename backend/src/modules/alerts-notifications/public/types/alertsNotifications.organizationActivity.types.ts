// Shapes of alerts-notifications' organization-activity port.

/** The kinds of organization activity alerts-notifications registers. */
export type AlertsNotificationsOrganizationActivityKind = 'dispatch';

/** Which organization the activity belongs to and what kind it is. */
export interface AlertsNotificationsOrganizationActivityInput {
    organizationId: string;
    kind: AlertsNotificationsOrganizationActivityKind;
}
