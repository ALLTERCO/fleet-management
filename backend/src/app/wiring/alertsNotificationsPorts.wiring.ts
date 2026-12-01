// Fills alerts-notifications' function ports with the same-rank or upper
// modules' code; app calls it once, as Nest starts building the context.
import {
    setAlertsNotificationsAttributeWindow,
    setAlertsNotificationsCostBudgetSpend,
    setAlertsNotificationsEnergySyncHealth,
    setAlertsNotificationsOrganizationActivity,
    setAlertsNotificationsUploadTicket
} from '../../modules/alerts-notifications/alerts-notifications.module';
import {setAlertsNotificationsRoutingMembership} from '../../modules/alerts-notifications/application/services/ports/routingMembership.slot';
import {EnergyFacade} from '../../modules/energy/public/facade/energy.facade';
import {PlacesDashboardsFacade} from '../../modules/places-dashboards/public/facade/placesDashboards.facade';
import {AlertsNotificationsAttributeWindowAdapter} from '../adapters/alertsNotificationsAttributeWindow.adapter';
import {AlertsNotificationsCostBudgetSpendAdapter} from '../adapters/alertsNotificationsCostBudgetSpend.adapter';
import {AlertsNotificationsEnergySyncHealthAdapter} from '../adapters/alertsNotificationsEnergySyncHealth.adapter';
import {AlertsNotificationsOrganizationActivityAdapter} from '../adapters/alertsNotificationsOrganizationActivity.adapter';
import {AlertsNotificationsRoutingMembershipAdapter} from '../adapters/alertsNotificationsRoutingMembership.adapter';
import {AlertsNotificationsUploadTicketAdapter} from '../adapters/alertsNotificationsUploadTicket.adapter';

import type {AppLookup} from '../boot/appLookup';

/** Fills alerts-notifications' ports; call once, before boot steps run. Facades come from the context when first used. */
export function wireAlertsNotificationsPorts(
    context: Promise<AppLookup>
): void {
    setAlertsNotificationsEnergySyncHealth(
        new AlertsNotificationsEnergySyncHealthAdapter(async () =>
            (await context).get(EnergyFacade)
        )
    );
    setAlertsNotificationsCostBudgetSpend(
        new AlertsNotificationsCostBudgetSpendAdapter(async () =>
            (await context).get(EnergyFacade)
        )
    );
    setAlertsNotificationsUploadTicket(
        new AlertsNotificationsUploadTicketAdapter(async () =>
            (await context).get(PlacesDashboardsFacade)
        )
    );
    // Needs nothing from Nest, so it answers from the first tick.
    setAlertsNotificationsAttributeWindow(
        new AlertsNotificationsAttributeWindowAdapter()
    );
    // Dispatch hot path: the adapter gets the built context here and keeps the
    // facade after first use, so calls reach it without an await. A failed
    // build is boot's error (main sees it through the context); the port keeps
    // rejecting with it as the cause.
    const organizationActivity =
        new AlertsNotificationsOrganizationActivityAdapter();
    setAlertsNotificationsOrganizationActivity(organizationActivity);
    void context.then(
        (app) => {
            organizationActivity.contextBuilt(app);
        },
        (error: unknown) => {
            organizationActivity.contextFailed(error);
        }
    );
    // Routing reads membership sync: same pattern, the facade kept after first use.
    const routingMembership = new AlertsNotificationsRoutingMembershipAdapter();
    setAlertsNotificationsRoutingMembership(routingMembership);
    void context.then(
        (app) => {
            routingMembership.contextBuilt(app);
        },
        (error: unknown) => {
            routingMembership.contextFailed(error);
        }
    );
}
