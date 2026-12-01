// The slot behind alerts-notifications' attribute-window port; app wiring fills it before boot.
import type {Contributor} from '../../../../../types/api/analytics';
import type {AlertsNotificationsAttributeWindow} from '../../../public/ports/alertsNotifications.attributeWindow.port';
import type {AlertsNotificationsContributorsQuery} from '../../../public/types/alertsNotifications.attributeWindow.types';

const NOT_WIRED = 'Alerts-notifications attribute window port is not wired';

// One slot, filled by app wiring before boot.
const slot: {window?: AlertsNotificationsAttributeWindow} = {};

export function setAlertsNotificationsAttributeWindow(
    window: AlertsNotificationsAttributeWindow | undefined
): void {
    slot.window = window;
}

/** Aggregated per-device rows for the window; rejects while unset. */
export function queryContributors(
    input: AlertsNotificationsContributorsQuery
): Promise<Contributor[]> {
    return slot.window
        ? slot.window.queryContributors(input)
        : Promise.reject(new Error(NOT_WIRED));
}
