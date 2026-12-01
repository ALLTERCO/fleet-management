// What alerts-notifications' rule sweep asks reports about per-device metric
// windows. Not a Nest token: app wiring fills alerts-notifications' internal
// slot with it before boot.
import type {Contributor} from '../../../../types/api/analytics';
import type {AlertsNotificationsContributorsQuery} from '../types/alertsNotifications.attributeWindow.types';

/** The attribute-window readings the rule sweep forwards to. */
export abstract class AlertsNotificationsAttributeWindow {
    /** One aggregated row per device with readings in the window. */
    public abstract queryContributors(
        input: AlertsNotificationsContributorsQuery
    ): Promise<Contributor[]>;
}
