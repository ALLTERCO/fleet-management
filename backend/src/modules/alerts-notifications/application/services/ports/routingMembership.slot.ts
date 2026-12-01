// The slot behind alerts-notifications' routing-membership port; app wiring fills it before boot.
import type {OrgMembershipIndex} from '../../../../identity-access/public/types/identityAccess.types';
import type {AlertsNotificationsRoutingMembership} from '../../../public/ports/alertsNotifications.routingMembership.port';

const NOT_WIRED = 'Alerts-notifications routing membership port is not wired';

// One slot, filled by app wiring before boot.
const slot: {membership?: AlertsNotificationsRoutingMembership} = {};

export function setAlertsNotificationsRoutingMembership(
    membership: AlertsNotificationsRoutingMembership | undefined
): void {
    slot.membership = membership;
}

/** The org's membership if already loaded; throws while unset. */
export function readOrgMembership(
    orgId: string
): OrgMembershipIndex | undefined {
    if (!slot.membership) throw new Error(NOT_WIRED);
    return slot.membership.readOrgMembership(orgId);
}

/** Loads the org's membership; rejects while unset. */
export function loadOrgMembership(orgId: string): Promise<OrgMembershipIndex> {
    return slot.membership
        ? slot.membership.loadOrgMembership(orgId)
        : Promise.reject(new Error(NOT_WIRED));
}
