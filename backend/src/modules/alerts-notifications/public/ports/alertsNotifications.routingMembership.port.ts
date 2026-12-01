// What alerts-notifications' routing asks identity-access: an org's device
// membership (places and groups). Not a Nest token: app wiring fills
// alerts-notifications' internal slot with it before boot.
import type {OrgMembershipIndex} from '../../../identity-access/public/types/identityAccess.types';

/** An org's device membership, as routing reads it. */
export abstract class AlertsNotificationsRoutingMembership {
    /** The org's membership if already loaded at its current access version; no I/O. */
    public abstract readOrgMembership(
        orgId: string
    ): OrgMembershipIndex | undefined;

    /** Loads the org's membership (coalesced, once per access version). */
    public abstract loadOrgMembership(
        orgId: string
    ): Promise<OrgMembershipIndex>;
}
