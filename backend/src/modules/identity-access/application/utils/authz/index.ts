// Authz module — public exports.

export {loadAuthzConfig} from '../../services/authz/config';
// Postgres-backed implementation of ResolverDb.
export {PostgresResolverDb} from '../../services/authz/db';
export {L1AuthzCache} from '../../services/authz/l1-cache';
export {InMemoryAuthzCache} from '../../services/authz/memory-cache';
export {RedisAuthzCache} from '../../services/authz/redis-cache';
// Resolver — pure helpers + orchestration.
export {
    actionAllowed,
    actionInStatement,
    buildEffectiveShape,
    check,
    denyRefuses,
    listAccessibleDevices,
    scopeMatches,
    simulate,
    statementCoversAction,
    statementMatches
} from '../../services/authz/resolver';
// Lazy-init singleton.
export {
    getAuthzRuntimeStatus,
    initAuthzRuntime,
    invalidateAuthzTenant,
    shutdownAuthzRuntime,
    tryGetAuthzRuntime
} from '../../services/authz/runtime';
export {
    type AuthzAuditEntry,
    AuthzAuditWriter,
    readyAuthzAuditWriter,
    writeAuthzAudit
} from './audit';
export {
    denyAllScope,
    idScope,
    unrestrictedScope
} from './contracts';
export {
    AuthzEvaluator,
    authzRequestForComponent,
    canPerform,
    canPerformAsync,
    canPerformComponentOperation,
    canPerformComponentOperationAsync,
    componentForResourceType,
    explainAccess,
    getReadableComponentIds,
    getReadableScope,
    getReadableScopeAsync,
    operationForAction,
    requireComponentPermission,
    requireComponentPermissionAsync,
    requirePermission,
    requirePermissionAsync,
    resourceTypeForComponent,
    scopeFilterToIds
} from './evaluator';
export {
    type AccessRoleSummary,
    accessProvenanceFromShape,
    effectiveShapeNoAccessReason,
    emptyAccessRoleSummary,
    statementToAccessProvenance,
    summarizeAccessProvenance
} from './provenance';
export {
    createDefaultResourceResolver,
    DashboardResourceResolver,
    DeviceResourceResolver,
    GroupResourceResolver,
    type ResourceResolver,
    ResourceResolverRegistry
} from './resources';

export type {AuthzConfig} from '../../services/authz/config';
export type {
    AssignmentRow,
    AssignmentSource,
    CheckRequest,
    PersonaRow,
    ResolverDb,
    ResolverDeps,
    SimulationResult
} from '../../services/authz/resolver';
export type {AuthzCache} from '../../types/authz/cache';
export type {AuthzRequest, AuthzRequestContext} from './contracts';
export type {CachedEffectiveShape, InvalidationHandler} from './types';
