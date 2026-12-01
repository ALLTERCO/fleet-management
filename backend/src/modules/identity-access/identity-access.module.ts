// The identity-access module's entry file.
import {Module} from '@nestjs/common';

import {RedisModule} from '../../platform/redis/redis.module';
import {SharedModule} from '../../platform/shared/shared.module';
import {ScopedTokenAccess} from './application/services/auth/scopedTokenAccess';
import {AccountStanding} from './application/services/authn/AccountStanding';
import {ExternalTokenUserResolver} from './application/services/authn/ExternalTokenUserResolver';
import {UserTokenAuthService} from './application/services/authn/UserTokenAuthService';
import {AuthzAuditWriter} from './application/services/authz/audit/AuthzAuditWriter';
import {RequirePermission} from './application/services/authz/evaluator/requirePermission';
import {OrgAccessCache} from './application/services/authz/identityAccessOrgAccessCache.service';
import {AuthzInvalidation} from './application/services/authz/invalidation';
import {OrganizationCacheVersions} from './application/services/authz/organizationCacheVersions';
import {AuthzResolverState} from './application/services/authz/resolver';
import {
    AuthzRuntimeService,
    invalidateAuthzTenantCache
} from './application/services/authz/runtime';
import {AuthzRuntimeHandle} from './application/services/authz/runtimeHandle';
import {AuthzVersionListener} from './application/services/authz/versionListener';
import AdminComponent from './application/services/component/AdminComponent';
import AuthComponent from './application/services/component/AuthComponent';
import DomainPolicyComponent from './application/services/component/DomainPolicyComponent';
import LoginTextComponent from './application/services/component/LoginTextComponent';
import PermissionComponent from './application/services/component/PermissionComponent';
import PersonaComponent from './application/services/component/PersonaComponent';
import PolicyComponent from './application/services/component/PolicyComponent';
import PrivacyComponent from './application/services/component/PrivacyComponent';
import RestrictionsComponent from './application/services/component/RestrictionsComponent';
import SecurityComponent from './application/services/component/SecurityComponent';
import UserGroupComponent from './application/services/component/UserGroupComponent';
import {GroupPolicySeed} from './application/services/groupPolicySeed';
import {DeploymentChecks} from './application/services/identity/deploymentChecks';
import IdentityComponent from './application/services/identity/IdentityComponent';
import {IdentityAccessGroupPolicyService} from './application/services/identityAccessGroupPolicy.service';
import {setAccountStanding} from './application/services/ports/accountStanding.slot';
import {setAuthShape} from './application/services/ports/authShape.slot';
import {setAuthzAuditWriter} from './application/services/ports/authzAuditWriter.slot';
import {setAuthzInvalidation} from './application/services/ports/authzInvalidation.slot';
import {setAuthzResolverState} from './application/services/ports/authzResolverState.slot';
import {setAuthzRuntimeService} from './application/services/ports/authzRuntimeService.slot';
import {setExternalTokenUserResolver} from './application/services/ports/externalTokenUserResolver.slot';
import {setGroupPolicy} from './application/services/ports/groupPolicy.slot';
import {setOrgAccessCache} from './application/services/ports/orgAccessCache.slot';
import {setOrganizationCacheVersions} from './application/services/ports/organizationCacheVersions.slot';
import {setRequirePermission} from './application/services/ports/requirePermission.slot';
import {setAuthzRuntimeHandle} from './application/services/ports/runtimeHandle.slot';
import {setTokenUserAuth} from './application/services/ports/tokenUserAuth.slot';
import {setUserCaches} from './application/services/ports/userCaches.slot';
import {setUserTokenAuthService} from './application/services/ports/userTokenAuthService.slot';
import {setZitadelService} from './application/services/ports/zitadel.slot';
import {User} from './application/services/user';
import {AuthShape} from './application/services/user/authShape';
import {EvictUserSession} from './application/services/user/evictUserSession';
import {UserCaches} from './application/services/user/identityAccessUserCaches.service';
import {PatMeta} from './application/services/user/patMeta';
import {ScopedPats} from './application/services/user/scopedPats';
import {SelfIdentity} from './application/services/user/selfIdentity';
import {ServiceUsers} from './application/services/user/serviceUsers';
import {SessionAuth} from './application/services/user/sessionAuth';
import {SessionNotifications} from './application/services/user/sessionNotifications';
import {TokenStore} from './application/services/user/tokenStore';
import {TokenUserAuth} from './application/services/user/tokenUser';
import UserComponent from './application/services/user/UserComponent';
import {UserProvisioning} from './application/services/user/userProvisioning';
import {ZitadelPats} from './application/services/user/zitadelPats';
import {ZitadelUserCrud} from './application/services/user/zitadelUserCrud';
import {ZitadelService} from './application/services/zitadel/ZitadelService';
import {ZitadelBrandingClient} from './application/services/zitadel/zitadelBrandingClient';
import {ZitadelErrorReferences} from './application/services/zitadel/zitadelErrorMap';
import {ZitadelSessionClient} from './application/services/zitadel/zitadelSessionClient';
import {ZitadelUserClient} from './application/services/zitadel/zitadelUserClient';
import {ZitadelActionsConfig} from './application/services/zitadelActions/config';
import {GrantRemovedHandler} from './application/services/zitadelActions/grantRemoved';
import {ZitadelActionInboxMetrics} from './application/services/zitadelActions/inboxMetrics';
import {RuntimeKeys} from './application/services/zitadelActions/runtimeKeys';
import {UserRemovedHandler} from './application/services/zitadelActions/userRemoved';
import {ZitadelWebhook} from './application/services/zitadelActions/webhook';
import {ScopedPatRetentionSweep} from './application/workers/user/identityAccessScopedPatRetention.worker';
import {UserCacheSweep} from './application/workers/user/identityAccessUserCacheSweep.worker';
import {PatRevokeWorker} from './application/workers/user/patRevokeWorker';
import {ZitadelActionInboxWorker} from './application/workers/zitadelActions/inboxWorker';
import {IdentityAccessAssignmentsFacade} from './public/facade/identityAccess.assignments.facade';
import {IdentityAccessAuditFacade} from './public/facade/identityAccess.audit.facade';
import {IdentityAccessCallersFacade} from './public/facade/identityAccess.callers.facade';
import {IdentityAccessDirectoryFacade} from './public/facade/identityAccess.directory.facade';
import {
    IdentityAccessFacade,
    identityAccess
} from './public/facade/identityAccess.facade';
import {IdentityAccessPermissionsFacade} from './public/facade/identityAccess.permissions.facade';
import {IdentityAccessZitadelFacade} from './public/facade/identityAccess.zitadel.facade';

import type {Provider, Type} from '@nestjs/common';

/** Fills a slot with the built provider, so plain function files can read it before they take it by constructor. */
function slotProvider<T>(
    token: string,
    provider: Type<T>,
    fill: (instance: T) => void
): Provider {
    return {
        provide: token,
        useFactory: (instance: T) => {
            fill(instance);
        },
        inject: [provider]
    };
}

const PROVIDERS: Provider[] = [
    {provide: IdentityAccessFacade, useValue: identityAccess},
    IdentityAccessAuditFacade,
    IdentityAccessAssignmentsFacade,
    IdentityAccessCallersFacade,
    IdentityAccessDirectoryFacade,
    IdentityAccessPermissionsFacade,
    IdentityAccessZitadelFacade,
    DeploymentChecks,
    ScopedPatRetentionSweep,
    UserCacheSweep,
    PatRevokeWorker,
    ZitadelActionInboxMetrics,
    ZitadelActionInboxWorker,
    AuthzVersionListener,
    RuntimeKeys,
    ZitadelActionsConfig,
    ZitadelWebhook,
    GrantRemovedHandler,
    UserRemovedHandler,
    IdentityComponent,
    GroupPolicySeed,
    ScopedTokenAccess,
    SessionNotifications,
    PatMeta,
    UserProvisioning,
    SelfIdentity,
    SessionAuth,
    EvictUserSession,
    ScopedPats,
    TokenStore,
    ServiceUsers,
    ZitadelPats,
    ZitadelUserCrud,
    ZitadelBrandingClient,
    ZitadelSessionClient,
    ZitadelUserClient,
    ZitadelErrorReferences,
    ZitadelService,
    // Plain function files read the service through the slot; Nest builds it before any boot step.
    slotProvider('ZITADEL_SERVICE_SLOT', ZitadelService, setZitadelService),
    UserCaches,
    // Plain function files read the caches through the slot; Nest builds them before any boot step.
    slotProvider('USER_CACHES_SLOT', UserCaches, setUserCaches),
    AuthzAuditWriter,
    // Plain function files read it through the slot; Nest builds it before any boot step.
    slotProvider(
        'AUTHZAUDITWRITER_SLOT',
        AuthzAuditWriter,
        setAuthzAuditWriter
    ),
    RequirePermission,
    // Plain function files read it through the slot; Nest builds it before any boot step.
    slotProvider(
        'REQUIREPERMISSION_SLOT',
        RequirePermission,
        setRequirePermission
    ),
    AuthzRuntimeHandle,
    // Plain function files read it through the slot; Nest builds it before any boot step.
    slotProvider(
        'RUNTIMEHANDLE_SLOT',
        AuthzRuntimeHandle,
        setAuthzRuntimeHandle
    ),
    OrganizationCacheVersions,
    // Plain function files read it through the slot; Nest builds it before any boot step.
    slotProvider(
        'ORGANIZATIONCACHEVERSIONS_SLOT',
        OrganizationCacheVersions,
        setOrganizationCacheVersions
    ),
    TokenUserAuth,
    // Plain function files read it through the slot; Nest builds it before any boot step.
    slotProvider('TOKENUSERAUTH_SLOT', TokenUserAuth, setTokenUserAuth),
    AuthShape,
    // Plain function files read it through the slot; Nest builds it before any boot step.
    slotProvider('AUTHSHAPE_SLOT', AuthShape, setAuthShape),
    IdentityAccessGroupPolicyService,
    // Plain function files read it through the slot; Nest builds it before any boot step.
    slotProvider(
        'GROUPPOLICY_SLOT',
        IdentityAccessGroupPolicyService,
        setGroupPolicy
    ),
    AccountStanding,
    // Plain function files read it through the slot; Nest builds it before any boot step.
    slotProvider('ACCOUNTSTANDING_SLOT', AccountStanding, setAccountStanding),
    ExternalTokenUserResolver,
    // Plain function files read it through the slot; Nest builds it before any boot step.
    slotProvider(
        'EXTERNALTOKENUSERRESOLVER_SLOT',
        ExternalTokenUserResolver,
        setExternalTokenUserResolver
    ),
    UserTokenAuthService,
    // Plain function files read it through the slot; Nest builds it before any boot step.
    slotProvider(
        'USERTOKENAUTHSERVICE_SLOT',
        UserTokenAuthService,
        setUserTokenAuthService
    ),
    AuthzInvalidation,
    // Plain function files read it through the slot; Nest builds it before any boot step.
    {
        provide: 'AUTHZINVALIDATION_SLOT',
        useFactory: (instance: AuthzInvalidation) => {
            setAuthzInvalidation(instance);
            instance.registerAuthzTenantCacheInvalidator(
                invalidateAuthzTenantCache
            );
        },
        inject: [AuthzInvalidation]
    },
    AuthzResolverState,
    // Plain function files read it through the slot; Nest builds it before any boot step.
    slotProvider(
        'AUTHZRESOLVERSTATE_SLOT',
        AuthzResolverState,
        setAuthzResolverState
    ),
    AuthzRuntimeService,
    // Plain function files read it through the slot; Nest builds it before any boot step.
    slotProvider(
        'AUTHZRUNTIMESERVICE_SLOT',
        AuthzRuntimeService,
        setAuthzRuntimeService
    ),
    OrgAccessCache,
    // Plain function files read it through the slot; Nest builds it before any boot step.
    slotProvider('ORGACCESSCACHE_SLOT', OrgAccessCache, setOrgAccessCache),
    User,
    AdminComponent,
    AuthComponent,
    DomainPolicyComponent,
    LoginTextComponent,
    PermissionComponent,
    PersonaComponent,
    PolicyComponent,
    PrivacyComponent,
    RestrictionsComponent,
    SecurityComponent,
    UserGroupComponent,
    UserComponent
];

const EXPORTS: Type[] = [
    IdentityAccessFacade,
    IdentityAccessAuditFacade,
    IdentityAccessAssignmentsFacade,
    IdentityAccessCallersFacade,
    IdentityAccessDirectoryFacade,
    IdentityAccessPermissionsFacade,
    IdentityAccessZitadelFacade,
    AuthzVersionListener,
    GroupPolicySeed,
    ZitadelActionInboxMetrics,
    GrantRemovedHandler,
    UserRemovedHandler,
    ScopedTokenAccess,
    SessionNotifications,
    ZitadelService,
    User
];

// The ports stay filled by app wiring before Nest starts, not by lifecycle hooks: boot steps read them first.
/** identity-access's permission facade, the same instance non-Nest callers use, and its callers topic facade. */
@Module({
    imports: [SharedModule, RedisModule],
    providers: PROVIDERS,
    exports: EXPORTS
})
export class IdentityAccessModule {}
