// Fills identity-access's ports with the lower modules' code; app calls it
// once before boot.
import {setAccessEvents} from '../../modules/identity-access/application/services/ports/accessEvents.slot';
import {setAuditSink} from '../../modules/identity-access/application/services/ports/auditSink.slot';
import {setDeviceMembership} from '../../modules/identity-access/application/services/ports/deviceMembership.slot';
import {setOrganizationProfiles} from '../../modules/identity-access/application/services/ports/organizationProfiles.slot';
import {setWriteFence} from '../../modules/identity-access/application/services/ports/writeFence.slot';
import {IdentityAccessAccessEventsAdapter} from '../adapters/identityAccessAccessEvents.adapter';
import {IdentityAccessAuditSinkAdapter} from '../adapters/identityAccessAuditSink.adapter';
import {IdentityAccessDeviceMembershipAdapter} from '../adapters/identityAccessDeviceMembership.adapter';
import {IdentityAccessOrganizationProfilesAdapter} from '../adapters/identityAccessOrganizationProfiles.adapter';
import {IdentityAccessWriteFenceAdapter} from '../adapters/identityAccessWriteFence.adapter';

export {AuthzVersionListener} from '../../modules/identity-access/application/services/authz/versionListener';
export {User} from '../../modules/identity-access/application/services/user';
export {DevicePermissions} from '../../modules/identity-access/application/services/web/devicePermissions';
export {ScopedTokenAuth} from '../../modules/identity-access/application/services/web/scopedTokenAuth';
export {ZitadelService} from '../../modules/identity-access/application/services/zitadel/ZitadelService';
export {ScopedPatRetentionSweep} from '../../modules/identity-access/application/workers/user/identityAccessScopedPatRetention.worker';
export {UserCacheSweep} from '../../modules/identity-access/application/workers/user/identityAccessUserCacheSweep.worker';
export {ZitadelActionInboxWorker} from '../../modules/identity-access/application/workers/zitadelActions/inboxWorker';

/** Fills identity-access's ports; call once, before boot. */
export function wireIdentityAccessPorts(): void {
    setAuditSink(new IdentityAccessAuditSinkAdapter());
    setOrganizationProfiles(new IdentityAccessOrganizationProfilesAdapter());
    setWriteFence(new IdentityAccessWriteFenceAdapter());
    setDeviceMembership(new IdentityAccessDeviceMembershipAdapter());
    setAccessEvents(new IdentityAccessAccessEventsAdapter());
}
