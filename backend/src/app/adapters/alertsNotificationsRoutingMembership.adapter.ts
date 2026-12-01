import {IdentityAccessCallersFacade} from '../../modules/identity-access/public/facade/identityAccess.callers.facade';

import type {AlertsNotificationsRoutingMembership} from '../../modules/alerts-notifications/public/ports/alertsNotifications.routingMembership.port';
import type {OrgMembershipIndex} from '../../modules/identity-access/public/types/identityAccess.types';
import type {AppLookup} from '../boot/appLookup';

const NOT_BUILT =
    'Alerts-notifications routing membership port is used before the app context is built';

/**
 * alerts-notifications' routing-membership port over identity-access's callers
 * facade. Wiring hands it the context once built; the facade is taken from it
 * on first use and kept, so the sync read reaches it without an await. Until
 * the context is built, or when its build failed, both members fail with that
 * as the cause.
 */
export class AlertsNotificationsRoutingMembershipAdapter
    implements AlertsNotificationsRoutingMembership
{
    private app: AppLookup | undefined;
    private callers: IdentityAccessCallersFacade | undefined;
    private buildFailure: unknown;

    /** The built context; the facade is taken from it on first use. */
    public contextBuilt(app: AppLookup): void {
        this.app = app;
    }

    /** The context failed to build; later calls fail with it as the cause. */
    public contextFailed(error: unknown): void {
        this.buildFailure = error;
    }

    public readOrgMembership(orgId: string): OrgMembershipIndex | undefined {
        return this.facade().readOrgMembership(orgId);
    }

    public loadOrgMembership(orgId: string): Promise<OrgMembershipIndex> {
        let callers: IdentityAccessCallersFacade;
        try {
            callers = this.facade();
        } catch (error) {
            // Callers expect a rejected promise, as from the async function before the port.
            return Promise.reject(error);
        }
        return callers.loadOrgMembership(orgId);
    }

    private facade(): IdentityAccessCallersFacade {
        if (this.callers) return this.callers;
        if (!this.app) throw new Error(NOT_BUILT, {cause: this.buildFailure});
        const callers = this.app.get(IdentityAccessCallersFacade);
        this.callers = callers;
        return callers;
    }
}
