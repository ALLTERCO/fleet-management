export {
    AuthzEvaluator,
    componentForResourceType,
    operationForAction,
    resourceTypeForComponent
} from '../../../services/authz/evaluator/AuthzEvaluator';
export {
    authzRequestForComponent,
    canPerformComponentOperation,
    canPerformComponentOperationAsync,
    hasTenantWideComponentPermission,
    isComponentPermissionAllowed,
    requireComponentPermission,
    requireComponentPermissionAsync,
    requireTenantWideComponentPermission
} from '../../../services/authz/evaluator/componentPermission';
export {
    getReadableComponentIds,
    getReadableScope,
    getReadableScopeAsync,
    scopeFilterToIds
} from '../../../services/authz/evaluator/getReadableScope';
export {
    assertDeviceUpdateAccess,
    canCrossOrganizationBoundary,
    canManageComponent,
    canManageOrganizationSettings,
    canPerformComponent,
    canReadComponent,
    canUseAuthenticatedRead,
    canUseAuthenticatedWrite,
    canUsePlatformAdmin,
    canUseTenantAdmin,
    canViewAuditLog,
    hasTenantAdminAuthority,
    hasTenantAdminAuthorityFor,
    reportsTenantAdmin
} from '../../../services/authz/evaluator/policies';
export {
    readableComponentIds,
    readableResourceAllowlists,
    readableResourceAllowlistsAsync,
    resolveReadableFilterIds
} from '../../../services/authz/evaluator/readableResourceAllowlists';
export {
    canPerform,
    canPerformAsync,
    requirePermission,
    requirePermissionAsync
} from '../../../services/authz/evaluator/requirePermission';
export {
    readableScopeDevices,
    requireScopeRead,
    type ScopeDeviceResolver,
    type ScopeReadSender
} from '../../../services/authz/evaluator/scopeRead';
export {resolveUiCapabilities} from '../../../services/authz/evaluator/uiCapabilities';
export {explainAccess} from './explainAccess';

export type {AccessExplanation} from './explainAccess';
