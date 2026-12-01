import {AlertsNotificationsOrganizationActivity} from '../../modules/alerts-notifications/public/ports/alertsNotifications.organizationActivity.port';
import {OrganizationLifecycleFacade} from '../../modules/organization-lifecycle/public/facade/organizationLifecycle.facade';

import type {AlertsNotificationsOrganizationActivityInput} from '../../modules/alerts-notifications/public/types/alertsNotifications.organizationActivity.types';
import type {AppLookup} from '../boot/appLookup';

const NOT_BUILT =
    'Alerts-notifications organization activity port is used before the app context is built';

/**
 * alerts-notifications' organization-activity port over organization-lifecycle's
 * facade. Wiring hands it the context once built; the facade is taken from it
 * on first use and kept, so the dispatch hot path reaches it without an await.
 * Until the context is built, or when its build failed, it rejects, so work
 * never runs unregistered.
 */
export class AlertsNotificationsOrganizationActivityAdapter
    implements AlertsNotificationsOrganizationActivity
{
    private app: AppLookup | undefined;
    private lifecycle: OrganizationLifecycleFacade | undefined;
    private buildFailure: unknown;

    /** The built context; the facade is taken from it on first use. */
    public contextBuilt(app: AppLookup): void {
        this.app = app;
    }

    /** The context failed to build; later calls reject with it as the cause. */
    public contextFailed(error: unknown): void {
        this.buildFailure = error;
    }

    public withOrganizationActivity<T>(
        input: AlertsNotificationsOrganizationActivityInput,
        work: (assertWritable: () => Promise<void>) => Promise<T>
    ): Promise<T> {
        if (this.lifecycle) {
            return this.lifecycle.withOrganizationActivity(input, work);
        }
        if (!this.app) {
            return Promise.reject(
                new Error(NOT_BUILT, {cause: this.buildFailure})
            );
        }
        let lifecycle: OrganizationLifecycleFacade;
        try {
            lifecycle = this.app.get(OrganizationLifecycleFacade);
        } catch (error) {
            // Callers expect a rejected promise, as from the async function before the port.
            return Promise.reject(error);
        }
        this.lifecycle = lifecycle;
        return lifecycle.withOrganizationActivity(input, work);
    }
}
