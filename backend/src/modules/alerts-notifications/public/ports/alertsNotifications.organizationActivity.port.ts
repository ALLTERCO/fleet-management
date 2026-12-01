// What alerts-notifications' outbox dispatch asks the organization lifecycle:
// run work as a registered activity of the organization. Not a Nest token: app
// wiring fills alerts-notifications' internal slot with it before boot.
import type {AlertsNotificationsOrganizationActivityInput} from '../types/alertsNotifications.organizationActivity.types';

/** Registers work as an activity of an organization while it runs. */
export abstract class AlertsNotificationsOrganizationActivity {
    /** Runs work as a registered activity; work gets a check that the organization still accepts writes. */
    public abstract withOrganizationActivity<T>(
        input: AlertsNotificationsOrganizationActivityInput,
        work: (assertWritable: () => Promise<void>) => Promise<T>
    ): Promise<T>;
}
