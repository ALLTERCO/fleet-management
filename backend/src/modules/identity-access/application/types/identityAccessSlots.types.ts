// What each slot in services/ports holds. The slot files import nothing from the classes, so a class that calls its slot does not form an import cycle with it; the types are filled in here.

import type {AccountStanding} from '../services/authn/AccountStanding';
import type {ExternalTokenUserResolver} from '../services/authn/ExternalTokenUserResolver';
import type {UserTokenAuthService} from '../services/authn/UserTokenAuthService';
import type {AuthzAuditWriter} from '../services/authz/audit/AuthzAuditWriter';
import type {RequirePermission} from '../services/authz/evaluator/requirePermission';
import type {AuthzInvalidation} from '../services/authz/invalidation';
import type {OrganizationCacheVersions} from '../services/authz/organizationCacheVersions';
import type {AuthzResolverState} from '../services/authz/resolver';
import type {AuthzRuntimeService} from '../services/authz/runtime';
import type {AuthzRuntimeHandle} from '../services/authz/runtimeHandle';
import type {AuthShape} from '../services/user/authShape';
import type {UserCaches} from '../services/user/identityAccessUserCaches.service';
import type {TokenUserAuth} from '../services/user/tokenUser';

declare module '../services/ports/accountStanding.slot' {
    interface AccountStandingSlot extends AccountStanding {}
}

declare module '../services/ports/authShape.slot' {
    interface AuthShapeSlot extends AuthShape {}
}

declare module '../services/ports/authzAuditWriter.slot' {
    interface AuthzAuditWriterSlot extends AuthzAuditWriter {}
}

declare module '../services/ports/authzInvalidation.slot' {
    interface AuthzInvalidationSlot extends AuthzInvalidation {}
}

declare module '../services/ports/authzResolverState.slot' {
    interface AuthzResolverStateSlot extends AuthzResolverState {}
}

declare module '../services/ports/authzRuntimeService.slot' {
    interface AuthzRuntimeServiceSlot extends AuthzRuntimeService {}
}

declare module '../services/ports/externalTokenUserResolver.slot' {
    interface ExternalTokenUserResolverSlot extends ExternalTokenUserResolver {}
}

declare module '../services/ports/organizationCacheVersions.slot' {
    interface OrganizationCacheVersionsSlot extends OrganizationCacheVersions {}
}

declare module '../services/ports/requirePermission.slot' {
    interface RequirePermissionSlot extends RequirePermission {}
}

declare module '../services/ports/runtimeHandle.slot' {
    interface AuthzRuntimeHandleSlot extends AuthzRuntimeHandle {}
}

declare module '../services/ports/tokenUserAuth.slot' {
    interface TokenUserAuthSlot extends TokenUserAuth {}
}

declare module '../services/ports/userCaches.slot' {
    interface UserCachesSlot extends UserCaches {}
}

declare module '../services/ports/userTokenAuthService.slot' {
    interface UserTokenAuthServiceSlot extends UserTokenAuthService {}
}
