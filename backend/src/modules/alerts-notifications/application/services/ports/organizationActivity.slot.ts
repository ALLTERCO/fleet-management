// The slot behind alerts-notifications' organization-activity port; app wiring fills it before boot.
import type {AlertsNotificationsOrganizationActivity} from '../../../public/ports/alertsNotifications.organizationActivity.port';
import type {AlertsNotificationsOrganizationActivityInput} from '../../../public/types/alertsNotifications.organizationActivity.types';

const NOT_WIRED =
    'Alerts-notifications organization activity port is not wired';

// One slot, filled by app wiring before boot.
const slot: {activity?: AlertsNotificationsOrganizationActivity} = {};

export function setAlertsNotificationsOrganizationActivity(
    activity: AlertsNotificationsOrganizationActivity | undefined
): void {
    slot.activity = activity;
}

/** Runs work as a registered organization activity; rejects while unset, so work never runs unregistered. */
export function withOrganizationActivity<T>(
    input: AlertsNotificationsOrganizationActivityInput,
    work: (assertWritable: () => Promise<void>) => Promise<T>
): Promise<T> {
    return slot.activity
        ? slot.activity.withOrganizationActivity(input, work)
        : Promise.reject(new Error(NOT_WIRED));
}
