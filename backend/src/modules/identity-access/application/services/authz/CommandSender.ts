import * as Observability from '../../../../../platform/observability/Observability';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {
    type AuthzAction,
    authzRolePriorityIndex
} from '../../../../../types/api/authzCatalog';
import {NODE_RED_SERVICE_USERNAME} from '../../utils/authn/serviceUsernames';
import {expandLocationScope} from '../../utils/authz/identityAccess.locationScope.util';
import {statementToAccessProvenance} from '../../utils/authz/provenance';
import {ANONYMOUS_USERNAME} from '../../utils/user/anonymous';
import {readyOrgAccessCache} from '../ports/orgAccessCache.slot';
import {authzAction, authzResourceType} from './actionMap';
import {getOrganizationAccessVersion} from './organizationCacheVersions';
import {
    denyRefuses,
    loadCachedEffectiveShape,
    actionAllowed as resolverActionAllowed,
    actionInStatement as resolverActionInStatement,
    applyBoundary as resolverApplyBoundary,
    buildEffectiveShape as resolverBuildEffectiveShape,
    check as resolverCheck,
    conditionMatches as resolverConditionMatches,
    statementCoversAction as resolverStatementCoversAction
} from './resolver';
import {tryGetAuthzRuntime} from './runtimeHandle';

import type {WebSocket} from 'ws';
import type {Caller} from '../../../../../platform/rpc/Caller';
import type {CallerFields} from '../../../../../platform/rpc/callerFactory';
import type {
    AccessibleReach,
    ComponentPermissionRequest,
    DenyScope,
    ScopeAllOptions,
    StatementGrantQuery
} from '../../../../../platform/rpc/reach';
import type {
    AccessProvenance,
    DenyReach,
    EffectiveShape,
    PrincipalType,
    Scope
} from '../../../../../platform/rpc/types';
import type {EffectiveShape as WireEffectiveShape} from '../../../../../types/api/authz';
import type {
    ComponentName,
    CrudOperation
} from '../../../../../types/api/permissions';
import type {OrgMembershipIndex} from '../../utils/authz/identityAccess.orgMembership.util';

const READ_REACH_KEY = 'read-reach';

const DEVICE_READ = {action: 'device:read', resourceType: 'device'} as const;
const LOCATION_READ = {
    action: 'location:read',
    resourceType: 'location'
} as const;

// The actions whose Denies take devices and places out of a reach.
interface ReachDenies {
    device: StatementGrantQuery;
    location: StatementGrantQuery;
}

const READ_DENIES: ReachDenies = {device: DEVICE_READ, location: LOCATION_READ};

const EMPTY_REACH: AccessibleReach = {
    deviceIds: new Set(),
    locationIds: new Set(),
    groupIds: new Set(),
    tagIds: new Set()
};

// The shape generation and access version say when the answer went stale.
interface AccessibleReachCache {
    reach: AccessibleReach | null;
    shapeGeneration: number;
    accessVersion: number;
}

// Shape consumed by resolverActionAllowed / resolverCheck. Built per-call by
// #buildPermissionResource from the in-memory membership indexes.
interface PermissionResource {
    type: string;
    id: string | number;
    locationId?: number;
    locationIds?: number[];
    deviceGroupIds?: number[];
    tags?: string[];
}

const authzLogger = getLogger('authz');

/** Membership for an org; fresh until the access version moves, as authorization is. */
export function readOrgMembership(
    orgId: string
): OrgMembershipIndex | undefined {
    return readyOrgAccessCache().readOrgMembership(orgId);
}

/** Loads once per org and version; concurrent callers share the load. */
export async function loadOrgMembership(
    orgId: string
): Promise<OrgMembershipIndex> {
    return readyOrgAccessCache().loadOrgMembership(orgId);
}

// Retry cadence after a failed effective-shape rebuild (deny-all until fixed).
const SHAPE_REBUILD_RETRY_MS = 30_000;

// Every action on every resource: what an admin persona's statement grants.
const FULL_TENANT_QUERY: StatementGrantQuery = {
    action: '*',
    resourceType: '*'
};

function orgWideQuery(
    component: ComponentName,
    operation: CrudOperation
): StatementGrantQuery {
    return {
        action: authzAction(component, operation),
        resourceType: authzResourceType(component)
    };
}

const DIRECT_SCOPE_FIELDS: readonly (keyof Scope)[] = [
    'device_ids',
    'dashboard_ids',
    'plugin_keys',
    'waiting_room_ids',
    'configuration_keys',
    'report_ids',
    'organization_ids',
    'alert_ids',
    'notification_ids',
    'integration_keys',
    'automation_ids'
];

function copyDirectScope(scope: Scope): Scope {
    const out: Scope = {};
    for (const field of DIRECT_SCOPE_FIELDS) {
        const value = scope[field];
        if (Array.isArray(value)) {
            (out as Record<string, unknown>)[field] = value;
        }
    }
    return out;
}

export function statementGrantsAction(
    stmt: EffectiveShape['statements'][number],
    query: StatementGrantQuery,
    ctx: {mfaPresent: boolean; sourceIp?: string}
): boolean {
    return (
        stmt.effect === 'Allow' &&
        resolverStatementCoversAction(stmt, query, ctx)
    );
}

// Pure: does device `id` fall under any indirect scope (group / tag / location)?
// Extracted from #expandDeviceIds for testability. The iteration over org
// devices is still O(orgIds) — true batching would require inverted indexes
// (groupId → deviceIds, etc.) and is tracked separately as a follow-up.
export interface DeviceMembershipIndexes {
    deviceToGroups: ReadonlyMap<string, ReadonlySet<number>> | null;
    deviceToTagKeys: ReadonlyMap<string, ReadonlySet<string>> | null;
    deviceToLocation: ReadonlyMap<string, number> | null;
}
// AND across populated selectors — identical semantics to the resolver's
// scopeMatches/expandScopeToDeviceIds, so the shape sent to the frontend
// never promises devices that enforcement would deny.
export function deviceMatchesScopeSelectors(
    id: string,
    indexes: DeviceMembershipIndexes,
    groupSet: ReadonlySet<number> | null,
    tagSet: ReadonlySet<string> | null,
    grantedLocs: ReadonlySet<number> | null,
    locationAncestors: (locId: number) => number[]
): boolean {
    if (groupSet && !deviceInAnyGroup(id, indexes, groupSet)) return false;
    if (tagSet && !deviceHasAnyTag(id, indexes, tagSet)) return false;
    if (grantedLocs) {
        if (!deviceInAnyLocation(id, indexes, grantedLocs, locationAncestors)) {
            return false;
        }
    }
    return true;
}

function deviceInAnyGroup(
    id: string,
    indexes: DeviceMembershipIndexes,
    groupSet: ReadonlySet<number>
): boolean {
    const groups = indexes.deviceToGroups?.get(id);
    if (!groups) return false;
    for (const g of groups) if (groupSet.has(g)) return true;
    return false;
}

function deviceHasAnyTag(
    id: string,
    indexes: DeviceMembershipIndexes,
    tagSet: ReadonlySet<string>
): boolean {
    const tags = indexes.deviceToTagKeys?.get(id);
    if (!tags) return false;
    for (const t of tags) if (tagSet.has(t)) return true;
    return false;
}

function deviceInAnyLocation(
    id: string,
    indexes: DeviceMembershipIndexes,
    grantedLocs: ReadonlySet<number>,
    locationAncestors: (locId: number) => number[]
): boolean {
    const loc = indexes.deviceToLocation?.get(id);
    if (loc === undefined) return false;
    for (const ancestor of locationAncestors(loc)) {
        if (grantedLocs.has(ancestor)) return true;
    }
    return false;
}

export default class CommandSender implements Caller {
    private permissions: Set<string>;
    private group: string;
    // All JWT roles, sorted by priority. group = roles[0].
    private roles: readonly string[];
    private socket?: WebSocket;
    private username?: string;
    private credentialId?: string;
    private displayName?: string;
    private email?: string;
    private emailVerified?: boolean;
    private organizationId?: string;
    private tenantPinned: boolean;
    private platformAdmin: boolean;
    private userId?: string;
    private trusted: boolean;
    private mfaPresent: boolean;
    private sourceIp?: string;
    // FM-issued scoped PAT only. Narrows the effective shape at the gate.
    private credentialBoundary?: Scope;
    // Surfaces a scoped credential is limited to (e.g. 'mcp:read').
    private credentialAudience: readonly string[];
    // Human vs automation vs internal — for slow-operation diagnostics.
    private principalType: PrincipalType;
    #accessCacheLoaded = false;
    #organizationAccessVersion = -1;
    // Reverse index: shellyID → Set<groupId> for O(1) membership lookups
    #deviceToGroups: Map<string, Set<number>> | null = null;
    #deviceToLocation: Map<string, number> | null = null;
    #deviceToTags: Map<string, Set<number>> | null = null;
    #deviceToTagKeys: Map<string, Set<string>> | null = null;
    #locationParents: Map<number, number | null> | null = null;
    #orgDeviceIds: ReadonlySet<string> | null = null;
    // V2 shape — populated at login by loadV2EffectiveShape() or via constructor for tests.
    #v2EffectiveShape: EffectiveShape | null = null;
    // Set with the shape: a shape with no Deny statement needs no Deny scan.
    #shapeHasDeny = false;
    // Dedupes concurrent shape rebuilds — invalidations + refreshes can race.
    #shapeRebuildInFlight: Promise<void> | null = null;
    #shapeRebuildRetryTimer: ReturnType<typeof setTimeout> | null = null;
    // Bumped on every invalidation; a rebuild applies its result only if
    // unchanged since it started, so it can't restore a revoked shape.
    #shapeGeneration = 0;
    // Moves whenever the effective shape is replaced or cleared, so a holder
    // of a result derived from it can tell the result went stale.
    #shapeVersion = 0;
    // Keyed by the grant query the reach was built from.
    #reachByGrant = new Map<string, AccessibleReachCache>();

    constructor(opts: CallerFields) {
        this.permissions = new Set(opts.permissions);
        const sorted = [...opts.roles].sort(
            (a, b) => authzRolePriorityIndex(a) - authzRolePriorityIndex(b)
        );
        this.roles = Object.freeze(sorted);
        // Group = roles[0] (priority pick). No separate input means callers
        // cannot create a group/roles[0] mismatch.
        this.group = this.roles[0] ?? '';
        this.socket = opts.socket;
        this.username = opts.username;
        this.credentialId = opts.credentialId;
        this.displayName = opts.displayName;
        this.email = opts.email;
        this.emailVerified = opts.emailVerified;
        this.organizationId = opts.organizationId;
        this.tenantPinned = opts.tenantPinned ?? false;
        this.platformAdmin = opts.isPlatformAdmin ?? false;
        this.userId = opts.userId;
        this.trusted = opts.trusted ?? false;
        this.mfaPresent = opts.mfaPresent ?? false;
        this.sourceIp = opts.sourceIp;
        this.#setShape(opts.v2Shape ?? null);
        this.credentialBoundary = opts.credentialBoundary;
        this.credentialAudience = Object.freeze([
            ...(opts.credentialAudience ?? [])
        ]);
        this.principalType = opts.principalType ?? 'user';
    }

    // Internal FM callers (INTERNAL/PLUGIN) are trusted; everyone else is the
    // principal type resolved at login.
    getPrincipalType(): PrincipalType {
        return this.trusted ? 'system' : this.principalType;
    }

    isMfaPresent(): boolean {
        return this.mfaPresent;
    }

    // Pinned to one client org — must survive snapshot/restore (report jobs)
    // or a platform admin regains cross-org reach off the live path.
    isTenantPinned(): boolean {
        return this.tenantPinned;
    }

    // Build V2 shape + warm caches at login. Single source for sync checks.
    // Atomic swap on success; preserve last-known-good shape on failure.
    // Concurrent calls dedupe via #shapeRebuildInFlight — one DB rebuild wins.
    async loadV2EffectiveShape(): Promise<void> {
        if (this.trusted) return;
        if (!this.userId || !this.organizationId) return;
        if (this.#shapeRebuildInFlight) return this.#shapeRebuildInFlight;
        const rt = tryGetAuthzRuntime();
        if (!rt) return;
        const startGen = this.#shapeGeneration;
        this.#shapeRebuildInFlight = (async () => {
            await this.#warmGroupListCache();
            try {
                // A scoped PAT gets a new sender per request, so it reads the
                // version-keyed cache; a session clears its shape without a
                // version bump, so it rebuilds from the DB.
                const request = {
                    userId: this.userId!,
                    tenantId: this.organizationId!,
                    builtInRoles: [...this.roles]
                };
                const shaped = this.credentialBoundary
                    ? resolverApplyBoundary(
                          await loadCachedEffectiveShape(
                              {cache: rt.cache, db: rt.db, l1: rt.l1},
                              request
                          ),
                          this.credentialBoundary
                      )
                    : await resolverBuildEffectiveShape(
                          {db: rt.db},
                          request.userId,
                          request.tenantId,
                          request.builtInRoles
                      );
                // Skip if invalidated mid-rebuild (stale state).
                if (this.#shapeGeneration === startGen) {
                    this.#setShape(shaped);
                    this.#shapeVersion++;
                    // A rebuild keeps the generation, so drop this by hand.
                    this.#reachByGrant.clear();
                }
            } catch (err) {
                // A null shape denies everything — this is availability
                // loss for an authenticated session, not a warning.
                authzLogger.error(
                    'loadV2EffectiveShape failed user=%s org=%s',
                    this.userId,
                    this.organizationId,
                    {err}
                );
                Observability.incrementCounter('authz_shape_rebuild_failed');
                this.#scheduleShapeRebuildRetry();
            }
        })().finally(() => {
            this.#shapeRebuildInFlight = null;
        });
        return this.#shapeRebuildInFlight;
    }

    // Ready for sync checks when the shape came with the caller (login, scoped
    // token): loads the org's devices and places it is checked against.
    async loadAccessData(): Promise<void> {
        if (this.trusted) return;
        await this.#warmGroupListCache();
    }

    // Self-heal after a failed rebuild: without this, a transient resolver
    // outage leaves the session deny-all until an external invalidation.
    // Background shape rebuild — log on failure, never let it escape.
    #fireShapeRebuild(): void {
        void this.loadV2EffectiveShape().catch((err) =>
            authzLogger.error('shape rebuild failed', {err})
        );
    }

    #scheduleShapeRebuildRetry(): void {
        if (this.#shapeRebuildRetryTimer) return;
        const timer = setTimeout(() => {
            this.#shapeRebuildRetryTimer = null;
            this.#fireShapeRebuild();
        }, SHAPE_REBUILD_RETRY_MS);
        timer.unref?.();
        this.#shapeRebuildRetryTimer = timer;
    }

    // Test-only: inject org access cache without warming from DB.
    _setAccessCacheForTest(cache: {
        orgDeviceIds: ReadonlySet<string>;
        deviceToGroups?: Map<string, Set<number>>;
        deviceToLocation?: Map<string, number>;
        deviceToTagKeys?: Map<string, Set<string>>;
        locationParents?: Map<number, number | null>;
    }): void {
        this.#orgDeviceIds = cache.orgDeviceIds;
        this.#deviceToGroups = cache.deviceToGroups ?? new Map();
        this.#deviceToLocation = cache.deviceToLocation ?? new Map();
        this.#deviceToTagKeys = cache.deviceToTagKeys ?? new Map();
        this.#deviceToTags = new Map();
        this.#locationParents = cache.locationParents ?? new Map();
        this.#accessCacheLoaded = true;
        this.#organizationAccessVersion = this.organizationId
            ? getOrganizationAccessVersion(this.organizationId)
            : 0;
    }

    getSourceIp(): string | undefined {
        return this.sourceIp;
    }

    /**
     * Identity for audit/actor snapshots. userId is the stable Zitadel sub,
     * username is the email, displayName is the operator's real name (falls
     * back to email when the token carries no `name` claim).
     */
    getUser():
        | {username?: string; displayName?: string; userId?: string}
        | undefined {
        if (this.username || this.userId) {
            return {
                username: this.username,
                displayName: this.displayName,
                userId: this.userId
            };
        }
        return undefined;
    }

    /**
     * The scoped credential this sender authenticated with, or undefined for a
     * person in a browser. Stamped on audit rows so "what did this agent key
     * change?" has an answer.
     */
    getCredentialId(): string | undefined {
        return this.credentialId;
    }

    /** Caller's own email from the login token; kept out of getUser() so
     *  audit and actor snapshots do not start copying personal data. */
    getEmail(): {address: string; verified?: boolean} | undefined {
        if (!this.email) return undefined;
        return {address: this.email, verified: this.emailVerified};
    }

    /** Zitadel sub claim — stable identifier for the authz resolver.
     *  Returns undefined for legacy / unauthenticated senders. */
    getUserId(): string | undefined {
        return this.userId;
    }

    /** Single home for "is this a real principal vs the anonymous sentinel".
     *  Trusted system callers (INTERNAL/PLUGIN), any caller with a verified
     *  identity (userId), or any named non-anonymous user are authenticated;
     *  only the anonymous sentinel is not. Used by permission predicates and
     *  to pick 403 (forbidden) vs 401 (no identity) on a denial. */
    isAuthenticated(): boolean {
        if (this.trusted || this.userId !== undefined) return true;
        return (
            this.username !== undefined && this.username !== ANONYMOUS_USERNAME
        );
    }

    /** Zitadel organization id, or undefined for unauthenticated/legacy senders. */
    getOrganizationId(): string | undefined {
        return this.organizationId;
    }

    /** Backend-internal caller (INTERNAL / PLUGIN). Must supply orgId explicitly. */
    isTrusted(): boolean {
        return this.trusted;
    }

    /** FM-issued scoped PATs can only subtract access; they never retain admin shortcuts. */
    hasCredentialBoundary(): boolean {
        return this.credentialBoundary !== undefined;
    }

    #setShape(shape: EffectiveShape | null): void {
        this.#v2EffectiveShape = shape;
        this.#shapeHasDeny =
            shape?.statements.some((s) => s.effect === 'Deny') ?? false;
    }

    // A scope-all Allow naming the action, unless a scope-all Deny wins.
    #grantsOrgWide(query: StatementGrantQuery, denyScope: DenyScope): boolean {
        const shape = this.#v2EffectiveShape;
        if (!shape) return false;
        if (this.deniesAction(query, denyScope)) return false;
        const ctx = {mfaPresent: this.mfaPresent, sourceIp: this.sourceIp};
        return shape.statements.some(
            (s) => s.scope.all === true && statementGrantsAction(s, query, ctx)
        );
    }

    /** Cross-org reach for one request: a Deny on this identity wins; no shape, no Denies known, no pass. */
    crossOrgAllows(request: ComponentPermissionRequest): boolean {
        if (!this.#v2EffectiveShape) return false;
        return !this.deniesRequest(request);
    }

    /** The Deny rule for one permission request: tenant-wide with no item, at the item otherwise. */
    deniesRequest(request: ComponentPermissionRequest): boolean {
        if (!this.#shapeHasDeny) return false;
        const query = orgWideQuery(request.component, request.operation);
        const reach =
            request.itemId === undefined
                ? 'scope-all'
                : this.#buildPermissionResource(
                      request.component,
                      query.resourceType,
                      request.itemId,
                      request.locationId
                  );
        return this.deniesAction(query, reach);
    }

    /** Whether a Deny in this caller's shape refuses the action at `reach` (resolver denyRefuses). */
    deniesAction(query: StatementGrantQuery, reach: DenyReach): boolean {
        const shape = this.#v2EffectiveShape;
        if (!shape || !this.#shapeHasDeny) return false;
        return denyRefuses(shape.statements, query, reach, {
            mfaPresent: this.mfaPresent,
            sourceIp: this.sourceIp
        });
    }

    // What the admin persona grants: every action, every resource, scope all.
    // No shape means no grant: authentication loads one for every principal.
    hasFullTenantAuthority(): boolean {
        if (this.hasCredentialBoundary()) return false;
        if (this.trusted || this.isPlatformAdmin()) return true;
        return this.#grantsOrgWide(FULL_TENANT_QUERY, 'scope-all');
    }

    // The admin shortcut for one action. A Deny naming it, at any scope, sends
    // the check to the statements, where the Deny wins for what it covers.
    // A shape without a Deny statement has nothing to match, so no query is built.
    hasFullTenantAuthorityFor(
        component: ComponentName,
        operation: CrudOperation
    ): boolean {
        if (!this.hasFullTenantAuthority()) return false;
        if (!this.#shapeHasDeny) return true;
        return !this.deniesAction(orgWideQuery(component, operation), 'any');
    }

    /** Platform-admin authority. Scoped PATs never keep admin shortcuts. */
    isPlatformAdmin(): boolean {
        if (this.hasCredentialBoundary()) return false;
        return this.platformAdmin;
    }

    /** Platform admin can cross tenants; pinned platform admins may not. */
    canCrossOrganizations(): boolean {
        return this.isPlatformAdmin() && !this.tenantPinned;
    }

    /**
     * True when the caller can read every device in its organization, so an
     * org-wide aggregate is theirs to see and a shared per-org cache of that
     * aggregate is reusable. Conservative: a non-admin holding an all-devices
     * grant returns false and takes the correct filter-then-aggregate path, just
     * without the cache fast path — never the reverse (no over-disclosure).
     */
    hasUnrestrictedDeviceRead(): boolean {
        return this.hasFullTenantAuthorityFor('devices', 'read');
    }

    /**
     * The one test for "this caller holds a scope-all grant for the query":
     * a statement whose scope is `all`, never one that only reaches some
     * items. The options name every way the callers differ.
     */
    grantsScopeAll(
        query: StatementGrantQuery,
        options: ScopeAllOptions
    ): boolean {
        // A Deny beats the implicit holder too, as it beats every admin shortcut.
        if (this.#implicitScopeAllHolder(options.implicitHolder))
            return !this.deniesAction(query, options.denyScope);
        if (
            options.credentialBoundary === 'refuse' &&
            this.credentialBoundary
        ) {
            return false;
        }
        return this.#grantsOrgWide(query, options.denyScope);
    }

    #implicitScopeAllHolder(
        holder: ScopeAllOptions['implicitHolder']
    ): boolean {
        if (holder === 'none') return false;
        if (this.trusted) return true;
        if (holder === 'platform-admin') return this.isPlatformAdmin();
        if (holder === 'cross-org-admin') return this.canCrossOrganizations();
        return false;
    }

    // Item-less tenant administration; a scope-all Deny beats even the admin persona.
    grantsTenantWide(
        component: ComponentName,
        operation: CrudOperation
    ): boolean {
        return this.grantsScopeAll(orgWideQuery(component, operation), {
            implicitHolder: 'platform-admin',
            credentialBoundary: 'applied',
            denyScope: 'scope-all'
        });
    }

    // Mutations with no item to check (a new root location) need a scope-all grant.
    async hasOrgWideAllowAsync(
        component: ComponentName,
        operation: CrudOperation
    ): Promise<boolean> {
        const needsShape =
            !this.trusted &&
            !this.canCrossOrganizations() &&
            !this.credentialBoundary;
        if (needsShape && !this.#v2EffectiveShape) {
            await this.loadV2EffectiveShape();
        }
        return this.grantsScopeAll(orgWideQuery(component, operation), {
            implicitHolder: 'cross-org-admin',
            credentialBoundary: 'refuse',
            denyScope: 'scope-all'
        });
    }

    // Read access exists, write does not.
    isViewer(): boolean {
        if (this.canWrite()) return false;
        return this.#anyAllowedAction((query) =>
            query.action.endsWith(':read')
        );
    }

    // True when no Allow statement reaches this caller at all.
    hasNoPermissions(): boolean {
        if (this.trusted) return false;
        return !this.#anyAllowedAction(() => true);
    }

    // True when user has any non-read Allow that no tenant-wide Deny cancels.
    canWrite(): boolean {
        if (this.trusted) return true;
        if (this.#nodeRedLegacyActionAllowed('*')) return true;
        return this.#anyAllowedAction(
            (query) =>
                !query.action.endsWith(':read') &&
                !this.deniesAction(query, 'scope-all')
        );
    }

    // Scan V2 shape for an Allow statement's action and resource type matching predicate.
    #anyAllowedAction(
        predicate: (query: StatementGrantQuery) => boolean
    ): boolean {
        const shape = this.#v2EffectiveShape;
        if (!shape) return false;
        for (const stmt of shape.statements) {
            if (stmt.effect !== 'Allow') continue;
            for (const action of stmt.actions) {
                for (const resourceType of stmt.resourceTypes) {
                    if (predicate({action, resourceType})) return true;
                }
            }
        }
        return false;
    }

    // Any Allow statement granting `action` on `resourceType`. Ignores scope —
    // used for component-level "does the user have any access?" checks.
    // Component-free any-allow check for resources that have no CRUD
    // component (authz_audit). Same shape, same statement rule as the
    // component path; no scope, because the resource is tenant-wide.
    allowsAction(action: AuthzAction, resourceType: string): boolean {
        if (this.trusted) return true;
        return (
            this.#hasAnyAllow(action, resourceType) ||
            this.#nodeRedLegacyActionAllowed(action)
        );
    }

    // A tenant-wide Deny leaves no item to allow, so it wins here too.
    #hasAnyAllow(action: string, resourceType: string): boolean {
        const shape = this.#v2EffectiveShape;
        if (!shape) return false;
        const query = {action, resourceType};
        if (this.deniesAction(query, 'scope-all')) return false;
        const ctx = {mfaPresent: this.mfaPresent, sourceIp: this.sourceIp};
        return shape.statements.some((stmt) =>
            statementGrantsAction(stmt, query, ctx)
        );
    }

    getGroup(): string {
        return this.group;
    }

    getRoles(): readonly string[] {
        return this.roles;
    }

    getPermissions(): readonly string[] {
        return [...this.permissions];
    }

    getCredentialBoundary(): Scope | undefined {
        return this.credentialBoundary;
    }

    getCredentialAudience(): readonly string[] {
        return this.credentialAudience;
    }

    getEffectiveShape(): WireEffectiveShape | null {
        if (this.trusted) return null;
        // Nothing to narrow in the UI when the caller may already do it all;
        // a Deny is a narrowing the UI must see.
        if (this.hasFullTenantAuthority() && !this.#shapeHasDeny) return null;
        const shape = this.#v2EffectiveShape;
        if (!shape) return null;
        const ctx = {mfaPresent: this.mfaPresent, sourceIp: this.sourceIp};
        const out: WireEffectiveShape['statements'] = [];
        for (const s of shape.statements) {
            const cond = s.condition;
            // Session-stable conditions (mfa, ip) — evaluate now and either
            // strip them or drop the statement. time.window is dynamic; keep.
            const stableCond = cond
                ? ({mfa: cond.mfa, ip: cond.ip} as typeof cond)
                : undefined;
            if (stableCond && !resolverConditionMatches(stableCond, ctx)) {
                continue;
            }
            const dynamicCond = cond?.time
                ? ({time: cond.time} as typeof cond)
                : undefined;
            const scope = this.#expandIndirectScope(s);
            out.push({
                actions: s.actions,
                ...(s.notActions ? {notActions: s.notActions} : {}),
                resourceTypes: s.resourceTypes,
                ...(s.notResourceTypes
                    ? {notResourceTypes: s.notResourceTypes}
                    : {}),
                scope,
                effect: s.effect,
                ...(dynamicCond ? {condition: dynamicCond} : {})
            });
        }
        return {statements: out};
    }

    getEffectiveAccessProvenance(): AccessProvenance[] {
        if (this.trusted) return [];
        const shape = this.#v2EffectiveShape;
        if (!shape) return [];
        return shape.statements.map(statementToAccessProvenance);
    }

    // Resolve indirect scopes into concrete IDs the FE can match exactly.
    // - Device membership (group/tag/location) -> device_ids.
    // - Location ancestors -> descendant location_ids (for location entities).
    #expandIndirectScope(s: {scope: Scope; resourceTypes: string[]}): Scope {
        const scope = s.scope;
        if (scope.all) return scope;
        const covers = (rt: string) =>
            s.resourceTypes.includes(rt) || s.resourceTypes.includes('*');
        const out = copyDirectScope(scope);

        const hasIndirect =
            scope.device_group_ids?.length ||
            scope.device_tags?.length ||
            scope.location_ids?.length;
        if (covers('device') && hasIndirect) {
            const expanded = this.#expandDeviceIds(scope);
            if (expanded !== null) {
                out.device_ids = expanded;
            }
            // ALSO preserve the original membership scope alongside the
            // expanded device_ids. Templates that render groups as
            // user-facing entities (showrooms, stores, sites) need the
            // original group/tag list to display empty containers too,
            // not just containers that already have at least one device.
            // Without this, expanding strips the "this user is scoped to
            // groups X,Y" intent from the wire shape.
            if (scope.device_group_ids) {
                out.device_group_ids = scope.device_group_ids;
            }
            if (scope.device_tags) out.device_tags = scope.device_tags;
        } else {
            if (scope.device_group_ids) {
                out.device_group_ids = scope.device_group_ids;
            }
            if (scope.device_tags) out.device_tags = scope.device_tags;
        }

        if (covers('location') && scope.location_ids?.length) {
            const descendants = this.#expandLocationDescendants(
                scope.location_ids
            );
            out.location_ids = descendants ?? scope.location_ids;
        } else if (scope.location_ids) {
            out.location_ids = scope.location_ids;
        }

        return out;
    }

    // Devices matching the scope: AND across every populated selector,
    // the resolver's enforcement semantics. location_ids match devices
    // whose location chain (self + ancestors) hits a granted location.
    #expandDeviceIds(scope: Scope): string[] | null {
        const orgIds = this.#orgDeviceIds;
        if (!orgIds) return null;
        const groupSet = scope.device_group_ids?.length
            ? new Set(scope.device_group_ids)
            : null;
        const tagSet = scope.device_tags?.length
            ? new Set(scope.device_tags)
            : null;
        const grantedLocs = scope.location_ids?.length
            ? new Set(scope.location_ids)
            : null;
        const direct = scope.device_ids?.length
            ? new Set(scope.device_ids)
            : null;
        // No indirect selectors → the direct list stands alone.
        if (!groupSet && !tagSet && !grantedLocs) {
            return direct ? Array.from(direct) : [];
        }
        const indexes: DeviceMembershipIndexes = {
            deviceToGroups: this.#deviceToGroups,
            deviceToTagKeys: this.#deviceToTagKeys,
            deviceToLocation: this.#deviceToLocation
        };
        const matched: string[] = [];
        for (const id of direct ?? orgIds) {
            if (
                deviceMatchesScopeSelectors(
                    id,
                    indexes,
                    groupSet,
                    tagSet,
                    grantedLocs,
                    (locId) => this.#locationAncestorIds(locId)
                )
            ) {
                matched.push(id);
            }
        }
        return matched;
    }

    // Locations whose ancestor chain hits any granted location id.
    #expandLocationDescendants(grantedIds: number[]): number[] | null {
        const parents = this.#locationParents;
        if (!parents) return null;
        const granted = new Set(grantedIds);
        const out = new Set<number>(grantedIds);
        for (const locId of parents.keys()) {
            if (out.has(locId)) continue;
            for (const ancestor of this.#locationAncestorIds(locId)) {
                if (granted.has(ancestor)) {
                    out.add(locId);
                    break;
                }
            }
        }
        return Array.from(out);
    }

    getShapeVersion(): number {
        return this.#shapeVersion;
    }

    // Security invalidation: clear shape → fail closed until rebuild.
    clearAuthzDecisionCaches(): void {
        this.#shapeGeneration++; // discard any in-flight (stale) rebuild
        this.#setShape(null);
        this.#shapeVersion++;
        this.#reachByGrant.clear();
        const pending = this.#shapeRebuildInFlight;
        // If one is mid-flight, rebuild fresh only after it frees the slot.
        if (pending)
            void pending
                .then(() => this.loadV2EffectiveShape())
                .catch((err) =>
                    authzLogger.error('shape rebuild failed', {err})
                );
        else this.#fireShapeRebuild();
    }

    // Precautionary refresh (Redis recovery): keep old shape valid
    // until atomic swap. No deny window for infra events.
    refreshShapeInBackground(): void {
        this.#fireShapeRebuild();
    }

    // ========================================================================
    // New CRUD Permission Methods
    // ========================================================================

    // Component-level CRUD check (no item id). Single source: V2 shape.
    hasCrudPermission(
        component: ComponentName,
        operation: CrudOperation
    ): boolean {
        return this.evaluateComponentPermission({component, operation});
    }

    // Read access on a single item.
    canAccessItem(component: ComponentName, itemId: string | number): boolean {
        return this.evaluateComponentPermission({
            component,
            operation: 'read',
            itemId
        });
    }

    /**
     * Combined check: CRUD permission + item access (if applicable).
     * This is the main method to use for permission checks.
     *
     * @param component - The component being accessed
     * @param operation - The CRUD operation being performed
     * @param itemId - Optional item ID for scoped components
     */
    // Single sync permission check. V2 shape is the only source.
    evaluateComponentPermission(request: ComponentPermissionRequest): boolean {
        const {component, operation, itemId} = request;
        if (this.trusted) return true;
        // Cross-org reach stays; a Deny assigned to this identity still wins.
        if (this.canCrossOrganizations()) return this.crossOrgAllows(request);

        // Devices: org-boundary fail-closed BEFORE admin shortcut.
        if (component === 'devices' && itemId !== undefined) {
            if (!this.#orgDeviceIds?.has(String(itemId))) return false;
        }

        if (this.hasFullTenantAuthorityFor(component, operation)) return true;
        if (!this.userId || !this.organizationId) return false;
        const shape = this.#v2EffectiveShape;
        if (!shape) {
            return this.#nodeRedLegacyActionAllowed(
                authzAction(component, operation)
            );
        }

        const resourceType = authzResourceType(component);

        // No itemId — component-level "does any statement grant this?".
        // Skip per-id scope checks so selected-scope users still pass UI gates.
        if (itemId === undefined) {
            const action = authzAction(component, operation);
            return (
                this.#hasAnyAllow(action, resourceType) ||
                this.#nodeRedLegacyActionAllowed(action)
            );
        }

        const resource = this.#buildPermissionResource(
            component,
            resourceType,
            itemId,
            request.locationId
        );
        const action = authzAction(component, operation);
        return (
            resolverActionAllowed(shape, action, resource, {
                mfaPresent: this.mfaPresent,
                sourceIp: this.sourceIp
            }) || this.#nodeRedLegacyActionAllowed(action)
        );
    }

    // Builds the {type, id, locationId?, locationIds?, deviceGroupIds?, tags?}
    // resource consumed by the resolver. Used by both sync + async paths so
    // the per-component membership lookup logic lives in one place.
    #buildPermissionResource(
        component: ComponentName,
        resourceType: string,
        itemId: string | number,
        locationId?: number
    ): PermissionResource {
        const resource: PermissionResource = {type: resourceType, id: itemId};
        if (component === 'devices') {
            const shellyId = String(itemId);
            const locationId = this.#deviceToLocation?.get(shellyId);
            if (locationId !== undefined) {
                resource.locationId = locationId;
                resource.locationIds = this.#locationAncestorIds(locationId);
            }
            resource.deviceGroupIds = Array.from(
                this.#deviceToGroups?.get(shellyId) ?? []
            );
            resource.tags = Array.from(
                this.#deviceToTagKeys?.get(shellyId) ?? []
            );
        } else if (component === 'locations') {
            const locId = Number(itemId);
            resource.locationId = locId;
            resource.locationIds = this.#locationAncestorIds(locId);
        } else if (locationId !== undefined) {
            // A location grant reaches this item through its place, not its id.
            resource.locationId = locationId;
            resource.locationIds = this.#locationAncestorIds(locationId);
        }
        return resource;
    }

    async evaluateComponentPermissionAsync(
        request: ComponentPermissionRequest
    ): Promise<boolean> {
        return await this.#evaluateComponentPermissionAsync(request);
    }

    // In-memory shape is authoritative when present, the access cache is
    // current, and no scoped-PAT boundary needs re-application per call.
    // invalidateAuthzTenant() bumps the access version before the awaited L2
    // invalidate, so a version mismatch means an invalidation is in flight.
    #canUseSyncShape(): boolean {
        if (this.credentialBoundary) return false;
        if (!this.#v2EffectiveShape) return false;
        if (!this.#accessCacheLoaded) return false;
        if (!this.organizationId) return false;
        return (
            this.#organizationAccessVersion ===
            getOrganizationAccessVersion(this.organizationId)
        );
    }

    async #evaluateComponentPermissionAsync(
        request: ComponentPermissionRequest
    ): Promise<boolean> {
        const {component, operation, itemId} = request;
        if (this.trusted) return true;
        // Cross-org reach stays; a Deny assigned to this identity still wins.
        if (this.canCrossOrganizations()) {
            if (!this.#v2EffectiveShape) await this.loadV2EffectiveShape();
            return this.crossOrgAllows(request);
        }
        if (!this.userId || !this.organizationId) return false;

        if (this.#canUseSyncShape()) {
            Observability.incrementCounter('authz_async_sync_fast_path');
            return this.evaluateComponentPermission(request);
        }

        const rt = tryGetAuthzRuntime();
        if (!rt) return false;

        if (
            component === 'devices' ||
            component === 'locations' ||
            request.locationId !== undefined
        ) {
            await this.#warmGroupListCache();
        }

        // Devices: explicit org-boundary fail-closed BEFORE admin shortcut.
        if (component === 'devices' && itemId !== undefined) {
            if (!this.#orgDeviceIds?.has(String(itemId))) return false;
        }

        if (this.hasFullTenantAuthorityFor(component, operation)) return true;

        const resourceType = authzResourceType(component);

        // List check (no itemId): any-allow on the shape. Per-row scope
        // pushdown narrows SQL through readableResourceAllowlistsAsync.
        if (itemId === undefined) {
            const action = authzAction(component, operation);
            if (!this.#v2EffectiveShape) await this.loadV2EffectiveShape();
            return (
                this.#hasAnyAllow(action, resourceType) ||
                this.#nodeRedLegacyActionAllowed(action)
            );
        }

        const resource = this.#buildPermissionResource(
            component,
            resourceType,
            itemId,
            request.locationId
        );
        const action = authzAction(component, operation);

        // Service users (Node-RED) use static perms, not a V2 assignment.
        // Checked first; returns false for normal users.
        if (this.#nodeRedLegacyActionAllowed(action)) return true;

        try {
            // Boundary set → the decision cache (keyed by user/tenant only)
            // cannot hold it; narrow the version-keyed cached shape instead.
            if (this.credentialBoundary) {
                const raw = await loadCachedEffectiveShape(
                    {cache: rt.cache, db: rt.db, l1: rt.l1},
                    {
                        userId: this.userId,
                        tenantId: this.organizationId,
                        builtInRoles: [...this.roles]
                    }
                );
                const narrowed = resolverApplyBoundary(
                    raw,
                    this.credentialBoundary
                );
                return resolverActionAllowed(narrowed, action, resource, {
                    mfaPresent: this.mfaPresent,
                    sourceIp: this.sourceIp
                });
            }
            return await resolverCheck(
                {cache: rt.cache, db: rt.db, l1: rt.l1},
                {
                    userId: this.userId,
                    tenantId: this.organizationId,
                    // Full sorted role set — additive, AWS-IAM style.
                    builtInRoles: [...this.roles],
                    action,
                    resource,
                    context: {
                        mfaPresent: this.mfaPresent,
                        sourceIp: this.sourceIp
                    }
                }
            );
        } catch (err) {
            authzLogger.warn(
                'v2 check failed user=%s org=%s component=%s item=%s',
                this.userId,
                this.organizationId,
                component,
                String(itemId ?? '*'),
                {err}
            );
            return false;
        }
    }

    #locationAncestorIds(locationId: number): number[] {
        const ids = [locationId];
        const parents = this.#locationParents;
        if (!parents) return ids;
        const seen = new Set(ids);
        let current: number | null | undefined = locationId;
        while (current !== null && current !== undefined) {
            current = parents.get(current);
            if (
                current === null ||
                current === undefined ||
                seen.has(current)
            ) {
                break;
            }
            seen.add(current);
            ids.push(current);
        }
        return ids;
    }

    // Devices, places, groups and tags this caller's reads reach; null = no
    // narrowing. A read Deny takes what it covers out of the reach.
    async accessibleReach(): Promise<AccessibleReach | null> {
        if (this.trusted) return null;
        if (
            this.hasFullTenantAuthorityFor('devices', 'read') &&
            this.hasFullTenantAuthorityFor('locations', 'read')
        ) {
            return null;
        }
        return this.#cachedReach(
            READ_REACH_KEY,
            () => this.#readScopesNarrowedByReach(),
            READ_DENIES
        );
    }

    // What the grants allowing this operation reach; null = tenant-wide. Only
    // the granting statements count, so one grant's reach never lends another
    // grant's rights. Scoped denies stay with the per-item resolver.
    async reachForOperation(
        component: ComponentName,
        operation: CrudOperation
    ): Promise<AccessibleReach | null> {
        if (this.trusted) return null;
        if (this.hasFullTenantAuthorityFor(component, operation)) return null;
        if (!this.#v2EffectiveShape) await this.loadV2EffectiveShape();
        const query = orgWideQuery(component, operation);
        return this.#cachedReach(
            query.action,
            () => this.#scopesGranting(query),
            null
        );
    }

    async #cachedReach(
        key: string,
        scopesOf: () => Scope[] | null,
        denies: ReachDenies | null
    ): Promise<AccessibleReach | null> {
        const accessVersion = this.#currentOrganizationAccessVersion();
        const cached = this.#reachByGrant.get(key);
        if (
            cached &&
            cached.shapeGeneration === this.#shapeGeneration &&
            cached.accessVersion === accessVersion
        ) {
            return cached.reach;
        }
        const shapeGeneration = this.#shapeGeneration;
        const reach = await this.#buildAccessibleReach(scopesOf(), denies);
        this.#reachByGrant.set(key, {reach, shapeGeneration, accessVersion});
        return reach;
    }

    // The places of accessibleReach(). null = unrestricted.
    async accessibleLocationIds(): Promise<number[] | null> {
        const reach = await this.accessibleReach();
        return reach === null ? null : Array.from(reach.locationIds);
    }

    // The name the authz evaluator calls; accessibleReach() is the one home.
    async getAllowedLocationIds(): Promise<number[] | null> {
        return this.accessibleLocationIds();
    }

    async #buildAccessibleReach(
        scopes: Scope[] | null,
        denies: ReachDenies | null
    ): Promise<AccessibleReach | null> {
        if (scopes === null) return null;
        if (scopes.length === 0) return EMPTY_REACH;
        await this.#warmGroupListCache();
        const parents = this.#locationParents ?? new Map();
        const deviceIds = new Set<string>();
        const grantedPlaces: number[] = [];
        for (const scope of scopes) {
            if (scope.all === true) {
                for (const id of this.#orgDeviceIds ?? []) deviceIds.add(id);
                for (const id of parents.keys()) grantedPlaces.push(id);
                continue;
            }
            for (const id of scope.location_ids ?? []) grantedPlaces.push(id);
            for (const id of this.#expandDeviceIds(scope) ?? []) {
                deviceIds.add(id);
            }
        }
        // Only a granted place opens its descendants, never a device's own.
        const locationIds = new Set(
            expandLocationScope(grantedPlaces, parents)
        );
        if (denies) this.#removeDeniedDevices(deviceIds, denies.device);
        const groupIds = new Set<number>();
        const tagIds = new Set<number>();
        for (const id of deviceIds) {
            const place = this.#deviceToLocation?.get(id);
            if (place !== undefined) locationIds.add(place);
            for (const g of this.#deviceToGroups?.get(id) ?? [])
                groupIds.add(g);
            for (const t of this.#deviceToTags?.get(id) ?? []) tagIds.add(t);
        }
        if (denies) this.#removeDeniedPlaces(locationIds, denies.location);
        return {deviceIds, locationIds, groupIds, tagIds};
    }

    #removeDeniedDevices(ids: Set<string>, query: StatementGrantQuery): void {
        for (const id of ids) {
            const device = this.#buildPermissionResource(
                'devices',
                query.resourceType,
                id
            );
            if (this.deniesAction(query, device)) ids.delete(id);
        }
    }

    #removeDeniedPlaces(ids: Set<number>, query: StatementGrantQuery): void {
        for (const id of ids) {
            const place = this.#buildPermissionResource(
                'locations',
                query.resourceType,
                id
            );
            if (this.deniesAction(query, place)) ids.delete(id);
        }
    }

    // null = a read grant has scope all and no read Deny narrows it.
    #readScopesNarrowedByReach(): Scope[] | null {
        if (this.#nodeRedLegacyReadsWholeTenant()) return null;
        const shape = this.#v2EffectiveShape;
        if (!shape) return [];
        const ctx = {mfaPresent: this.mfaPresent, sourceIp: this.sourceIp};
        const readDenied =
            this.deniesAction(DEVICE_READ, 'any') ||
            this.deniesAction(LOCATION_READ, 'any');
        const scopes: Scope[] = [];
        for (const stmt of shape.statements) {
            const grantsRead =
                statementGrantsAction(stmt, LOCATION_READ, ctx) ||
                statementGrantsAction(stmt, DEVICE_READ, ctx);
            if (!grantsRead) continue;
            if (stmt.scope.all === true && !readDenied) return null;
            scopes.push(stmt.scope);
        }
        return scopes;
    }

    // null = a tenant-wide grant allows it; [] = nothing does.
    #scopesGranting(query: StatementGrantQuery): Scope[] | null {
        if (this.#nodeRedLegacyActionAllowed(query.action)) return null;
        if (this.#grantsOrgWide(query, 'scope-all')) return null;
        const shape = this.#v2EffectiveShape;
        if (!shape) return [];
        if (this.deniesAction(query, 'scope-all')) return [];
        const ctx = {mfaPresent: this.mfaPresent, sourceIp: this.sourceIp};
        return shape.statements
            .filter((stmt) => statementGrantsAction(stmt, query, ctx))
            .map((stmt) => stmt.scope);
    }

    #currentOrganizationAccessVersion(): number {
        return this.organizationId
            ? getOrganizationAccessVersion(this.organizationId)
            : 0;
    }

    // SQL allowlist for `device:read`, including group/location/tag scopes.
    async getAllowedDeviceIds(): Promise<string[] | null> {
        if (this.trusted) return null;
        if (this.hasFullTenantAuthorityFor('devices', 'read')) return null;
        await this.#warmGroupListCache();
        const orgDeviceIds = this.#orgDeviceIds;
        if (!orgDeviceIds) return [];
        return Array.from(
            await this.filterAccessibleDevices(Array.from(orgDeviceIds))
        );
    }

    // Scan V2 shape for `${resourceType}:read` Allow statements; return the
    // union of scope.<scopeField>. Returns null (no restriction) if any
    // statement has scope.all OR uses indirect device scoping (group / tag /
    // location-mediated device access can't be enumerated synchronously).
    // Empty array = deny all.
    getAllowedIdsForResource<T extends number | string>(
        resourceType: string,
        scopeField: keyof Scope
    ): T[] | null {
        if (this.trusted) return null;
        const action = `${resourceType}:read`;
        // Service static perms are tenant-wide, like a scope.all statement.
        if (this.#nodeRedLegacyActionAllowed(action)) return null;
        const shape = this.#v2EffectiveShape;
        if (!shape) return [];
        if (this.deniesAction({action, resourceType}, 'scope-all')) return [];
        const ids = new Set<T>();
        for (const stmt of shape.statements) {
            if (stmt.effect !== 'Allow') continue;
            if (!stmt.actions.includes(action) && !stmt.actions.includes('*'))
                continue;
            if (
                !stmt.resourceTypes.includes(resourceType) &&
                !stmt.resourceTypes.includes('*')
            )
                continue;
            if (stmt.scope.all) return null;
            if (
                resourceType === 'device' &&
                (stmt.scope.device_group_ids?.length ||
                    stmt.scope.location_ids?.length ||
                    stmt.scope.device_tags?.length)
            ) {
                return null;
            }
            const list = stmt.scope[scopeField] as T[] | undefined;
            if (list) for (const id of list) ids.add(id);
        }
        const query = {action, resourceType};
        return Array.from(ids).filter(
            (id) => !this.deniesAction(query, {type: resourceType, id})
        );
    }

    // SQL allowlist resolver per component. Maps component → V2 resource +
    // scope-id field. Resources without per-id scope (groups, tags) return
    // null/[] based on whether ANY read is granted.
    getAllowedIdsForComponent<T extends number | string>(
        component: ComponentName
    ): T[] | null {
        if (this.trusted) return null;
        if (this.hasFullTenantAuthorityFor(component, 'read')) return null;
        const resourceType = authzResourceType(component);
        const idScope: Record<string, keyof Scope> = {
            device: 'device_ids',
            location: 'location_ids',
            dashboard: 'dashboard_ids',
            group: 'device_group_ids',
            device_group: 'device_group_ids',
            plugin: 'plugin_keys',
            waiting_room: 'waiting_room_ids',
            configuration: 'configuration_keys',
            report: 'report_ids',
            organization: 'organization_ids',
            alert: 'alert_ids',
            notification: 'notification_ids',
            integration: 'integration_keys',
            automation: 'automation_ids'
        };
        const scopeField = idScope[resourceType];
        if (scopeField) {
            return this.getAllowedIdsForResource<T>(resourceType, scopeField);
        }
        // No per-id scope (groups, tags, configurations, etc.) — all-or-nothing.
        return this.evaluateComponentPermission({
            component,
            operation: 'read'
        })
            ? null
            : [];
    }

    // ========================================================================
    // Legacy Permission Methods (kept for backward compatibility)
    // ========================================================================

    /**
     * Legacy permission check using permission strings.
     * @deprecated Use hasCrudPermission() or evaluateComponentPermission() instead
     */
    hasPermission(permission: string): boolean {
        // Boundary set -> deny legacy permission strings entirely; bounded
        // credentials must pass through V2 checks where the boundary is applied.
        if (this.hasCredentialBoundary()) return false;
        return (
            this.hasFullTenantAuthority() || this.#hasPermissionRule(permission)
        );
    }

    hasExactPermission(permission: string): boolean {
        if (this.hasCredentialBoundary()) return false;
        return (
            this.hasFullTenantAuthority() || this.permissions.has(permission)
        );
    }

    // Same reads that open the whole reach for a scope.all statement.
    #nodeRedLegacyReadsWholeTenant(): boolean {
        return (
            this.#nodeRedLegacyActionAllowed('location:read') ||
            this.#nodeRedLegacyActionAllowed('device:read')
        );
    }

    #nodeRedLegacyActionAllowed(action: string): boolean {
        // Boundary only narrows the V2 shape — legacy fallback would bypass it.
        if (this.hasCredentialBoundary()) return false;
        if (
            this.username !== NODE_RED_SERVICE_USERNAME &&
            this.group !== 'automation_service'
        )
            return false;
        if (this.permissions.has('*')) return true;
        return resolverActionInStatement(action, [...this.permissions]);
    }

    // Async path warms the per-org cache before resolving.
    async canAccessDevice(shellyId: string): Promise<boolean> {
        return this.evaluateComponentPermissionAsync({
            component: 'devices',
            operation: 'read',
            itemId: shellyId
        });
    }

    async #warmGroupListCache(): Promise<void> {
        // No org context → no group-scoped fallback is possible for this sender.
        if (!this.organizationId) {
            this.#accessCacheLoaded = true;
            this.#deviceToGroups = new Map();
            this.#deviceToLocation = new Map();
            this.#deviceToTags = new Map();
            this.#deviceToTagKeys = new Map();
            this.#locationParents = new Map();
            this.#orgDeviceIds = new Set();
            this.#organizationAccessVersion = 0;
            return;
        }
        const orgKey = this.organizationId;
        const currentVersion = getOrganizationAccessVersion(orgKey);

        const cached = readyOrgAccessCache().cachedAccess(orgKey);
        if (cached && cached.version === currentVersion) {
            this.#accessCacheLoaded = true;
            this.#deviceToGroups = cached.deviceToGroups;
            this.#deviceToLocation = cached.deviceToLocation;
            this.#deviceToTags = cached.deviceToTags;
            this.#deviceToTagKeys = cached.deviceToTagKeys;
            this.#locationParents = cached.locationParents;
            this.#orgDeviceIds = cached.orgDeviceIds;
            this.#organizationAccessVersion = currentVersion;
            readyOrgAccessCache().touchAccessCache(orgKey, cached);
            return;
        }

        if (
            !this.#accessCacheLoaded ||
            this.#organizationAccessVersion !== currentVersion
        ) {
            if (this.#organizationAccessVersion !== currentVersion) {
                this.#deviceToGroups = null;
                this.#deviceToLocation = null;
                this.#deviceToTags = null;
                this.#deviceToTagKeys = null;
                this.#locationParents = null;
                this.#orgDeviceIds = null;
            }

            // Coalesced per org; stamps the version only on success.
            const built = await readyOrgAccessCache().rebuildOrgAccess(
                orgKey,
                currentVersion
            );

            this.#accessCacheLoaded = true;
            this.#organizationAccessVersion = currentVersion;
            this.#deviceToGroups = built.deviceToGroups;
            this.#deviceToLocation = built.deviceToLocation;
            this.#deviceToTags = built.deviceToTags;
            this.#deviceToTagKeys = built.deviceToTagKeys;
            this.#locationParents = built.locationParents;
            this.#orgDeviceIds = built.orgDeviceIds;
        }
    }

    // Tri-state: true/false = confident, null = stale cache → defer to async.
    // trusted + global provider support ignores #orgDeviceIds.
    canAccessDeviceSync(shellyId: string): boolean | null {
        if (this.trusted) return true;
        if (this.canCrossOrganizations()) {
            return this.crossOrgAllows({
                component: 'devices',
                operation: 'read',
                itemId: shellyId
            });
        }
        if (this.organizationId) {
            const currentVersion = getOrganizationAccessVersion(
                this.organizationId
            );
            if (this.#organizationAccessVersion !== currentVersion) return null;
        }
        return this.evaluateComponentPermission({
            component: 'devices',
            operation: 'read',
            itemId: shellyId
        });
    }

    // Batch device-read filter. Iterates the in-memory V2 shape — no DB hits.
    // Caller must have a loaded shape (true for any post-login sender).
    async filterAccessibleDevices(shellyIDs: string[]): Promise<Set<string>> {
        if (this.trusted) return new Set(shellyIDs);
        if (this.canCrossOrganizations()) {
            return new Set(
                shellyIDs.filter((itemId) =>
                    this.crossOrgAllows({
                        component: 'devices',
                        operation: 'read',
                        itemId
                    })
                )
            );
        }
        await this.#warmGroupListCache();
        const accessible = new Set<string>();
        for (const id of shellyIDs) {
            if (
                this.evaluateComponentPermission({
                    component: 'devices',
                    operation: 'read',
                    itemId: id
                })
            )
                accessible.add(id);
        }
        return accessible;
    }

    #hasPermissionRule(requiredPermission: string) {
        const requiredParts = requiredPermission.split('.');
        if (requiredParts.length < 2) return false;

        for (const userPermission of this.permissions) {
            const userParts = userPermission.split('.');

            let match = true;
            for (let i = 0; i < requiredParts.length; i++) {
                if (userParts[i] === '*') {
                    match = true;
                    break;
                }
                if (
                    userParts[i]?.toLowerCase() !==
                    requiredParts[i]?.toLowerCase()
                ) {
                    match = false;
                    break;
                }
            }

            if (match) return true;
        }

        return false;
    }

    getSocket() {
        return this.socket;
    }

    toString() {
        return `CommandSender(${this.group})[${Array.from(this.permissions).join(',')}]`;
    }

    static readonly INTERNAL = new CommandSender({
        permissions: ['*'],
        roles: ['admin'],
        trusted: true
    });
    // No wildcard grant: plugin calls are gated by the rpcAllowlist at dispatch
    // (Workers.isRpcAllowed). An empty set removes the latent fleet-wide grant
    // if `trusted` is ever relaxed.
    static readonly PLUGIN = new CommandSender({
        permissions: [],
        roles: ['plugins'],
        trusted: true
    });
}
