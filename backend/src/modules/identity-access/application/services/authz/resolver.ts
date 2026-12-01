// Authz resolver — pure helpers + cached orchestration.

import {createHash} from 'node:crypto';

import {Injectable} from '@nestjs/common';

import * as Observability from '../../../../../platform/observability/Observability';
import {ObservabilityRecorder} from '../../../../../platform/observability/services/observabilityRecorder.service';
import {BoundedMap} from '../../../../../platform/shared/services/boundedMap';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {isExplicitScope} from '../../utils/authz/scopeGuard';
import {requestContextCacheKey} from '../../utils/authz/types';
import {readyAuthzResolverState} from '../ports/authzResolverState.slot';
import {getOrganizationAccessVersion} from './organizationCacheVersions';

import type {
    DenyReach,
    EffectiveShape,
    ResolvedStatement,
    ResourceRef,
    Scope,
    StatementCondition
} from '../../../../../platform/rpc/types';
import type {AuthzCache} from '../../types/authz/cache';
import type {
    CachedEffectiveShape,
    RequestContext
} from '../../utils/authz/types';
import type {L1AuthzCache, L1DecisionKey} from './l1-cache';

// Stable hash for cache key — sorted set so role order doesn't matter.
function hashRoles(roles: readonly string[]): string {
    const sorted = [...new Set(roles)].sort();
    return createHash('sha256')
        .update(sorted.join('\x1f'))
        .digest('base64url')
        .slice(0, 16);
}

// One mark per assignment per window keeps last_used_at writes to one a minute.
const ASSIGNMENT_USE_MARK_INTERVAL_MS = 60_000;
const ASSIGNMENT_USE_MARK_MAX_KEYS = 10_000;

// ─── Public types ─────────────────────────────────────────────────

export interface CheckRequest {
    userId: string;
    tenantId: string;
    builtInRoles: string[]; // identity-source roles: only dev mode supplies any
    action: string;
    resource: ResourceRef;
    context?: RequestContext;
}

export type AssignmentSource =
    | 'built-in-jwt'
    | 'group-assignment'
    | 'user-assignment';

export interface SimulationResult {
    decision: boolean;
    matchedBy: Array<{
        source: AssignmentSource;
        persona: string;
        scope?: Scope;
    }>;
}

export interface ResolverDeps {
    cache: AuthzCache;
    db: ResolverDb;
    l1?: L1AuthzCache;
}

export interface PersonaRow {
    id: string;
    key: string;
    statements: ResolvedStatement[];
    version: number;
    // True for the 8 seeded system personas (tenant_id IS NULL).
    is_system_managed: boolean;
}

export interface AssignmentRow {
    id: string;
    subject_type: 'user' | 'user_group';
    subject_id: string;
    persona_id: string;
    scope: Scope;
    expires_at?: string | null;
    created_by?: string | null;
}

export interface ResolverDb {
    getSystemPersonas(keys: string[]): Promise<PersonaRow[]>;
    /** Durable shadow of the tenant authz version (organization.profile.authz_version). */
    getDurableTenantVersion(tenantId: string): Promise<number>;
    getGroupsForUser(userId: string, tenantId: string): Promise<string[]>;
    getAssignmentsForSubjects(
        tenantId: string,
        subjects: Array<{type: 'user' | 'user_group'; id: string}>
    ): Promise<AssignmentRow[]>;
    getPersonasByIds(
        tenantId: string,
        personaIds: string[]
    ): Promise<PersonaRow[]>;
    getAllDeviceIdsForTenant(tenantId: string): Promise<string[]>;
    getDeviceIdsByLocations(
        tenantId: string,
        locationIds: number[]
    ): Promise<string[]>;
    getDeviceIdsByDeviceGroups(
        tenantId: string,
        deviceGroupIds: number[]
    ): Promise<string[]>;
    getDeviceIdsByTags(tenantId: string, tags: string[]): Promise<string[]>;
    markAssignmentsUsed(
        tenantId: string,
        assignmentIds: string[]
    ): Promise<void>;
}

// ─── Pure helpers (implemented + tested) ──────────────────────────

// Per-dimension AND-intersect of two scopes. null = empty intersection.
export function scopeIntersect(
    statement: Scope,
    boundary: Scope
): Scope | null {
    if (boundary.all === true) return statement;
    if (statement.all === true) return {...boundary};
    const out: Scope = {};
    const dims: Array<keyof Scope> = [
        'device_ids',
        'location_ids',
        'device_group_ids',
        'device_tags',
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
    for (const dim of dims) {
        const s = statement[dim] as readonly (string | number)[] | undefined;
        const b = boundary[dim] as readonly (string | number)[] | undefined;
        if (s && b) {
            const sSet = new Set(s.map(String));
            const intersection = b.filter((x) => sSet.has(String(x)));
            if (intersection.length === 0) return null;
            (out as Record<string, unknown>)[dim] = intersection;
        } else if (s) {
            (out as Record<string, unknown>)[dim] = [...s];
        } else if (b) {
            (out as Record<string, unknown>)[dim] = [...b];
        }
    }
    return scopeIsExplicit(out) ? out : null;
}

// Pattern-aware. boundary supports 'type:verb' / 'type:*' / '*:verb' / '*'.
export function intersectActions(
    statementActions: readonly string[],
    boundaryActions: readonly string[]
): string[] {
    if (boundaryActions.includes('*')) return [...statementActions];
    const out = new Set<string>();
    for (const action of statementActions) {
        const [stmtType, stmtVerb] = (action === '*' ? '*:*' : action).split(
            ':'
        );
        for (const pattern of boundaryActions) {
            const [patType, patVerb] = pattern.split(':');
            if (!stmtType || !stmtVerb || !patType || !patVerb) continue;
            const type =
                stmtType === '*'
                    ? patType
                    : patType === '*' || patType === stmtType
                      ? stmtType
                      : undefined;
            const verb =
                stmtVerb === '*'
                    ? patVerb
                    : patVerb === '*' || patVerb === stmtVerb
                      ? stmtVerb
                      : undefined;
            if (type && verb) out.add(`${type}:${verb}`);
        }
    }
    return [...out];
}

export function applyBoundary(
    shape: EffectiveShape,
    boundary: Scope | undefined
): EffectiveShape {
    if (!boundary) return shape;
    // all=true still narrows when actions is set.
    if (boundary.all === true && !boundary.actions) return shape;
    const out: ResolvedStatement[] = [];
    let hasAllow = false;
    for (const s of shape.statements) {
        // A key may only subtract; editing a Deny could drop it.
        if (s.effect === 'Deny') {
            out.push(s);
            continue;
        }
        const narrowedScope =
            boundary.all === true ? s.scope : scopeIntersect(s.scope, boundary);
        if (!narrowedScope) continue;
        const narrowedActions = boundary.actions
            ? intersectActions(s.actions, boundary.actions)
            : s.actions;
        if (narrowedActions.length === 0) continue;
        hasAllow = true;
        out.push({...s, scope: narrowedScope, actions: narrowedActions});
    }
    return hasAllow ? {statements: out} : {statements: []};
}

// Delegates to the one scope guard so the dimension list has a single home.
export function scopeIsExplicit(scope: Scope): boolean {
    return isExplicitScope(scope);
}

export function scopeMatches(scope: Scope, resource: ResourceRef): boolean {
    if (!scopeIsExplicit(scope)) return false;
    if (scope.all === true) return true;
    // Alerts and entities of a device reach the caller through the alert and
    // entity reach rules, never through an id that happens to equal a device id.
    if (!stringScopeMatches(scope.device_ids, 'device', resource)) return false;
    if (scope.location_ids?.length) {
        const resourceLocationIds =
            resource.locationIds ??
            (resource.locationId === undefined ? [] : [resource.locationId]);
        const has = scope.location_ids.some((id) =>
            resourceLocationIds.includes(id)
        );
        if (!has) return false;
    }
    if (scope.device_group_ids?.length) {
        const has =
            isDeviceGroupResourceInScope(resource, scope.device_group_ids) ||
            Boolean(
                resource.deviceGroupIds?.some((groupId) =>
                    scope.device_group_ids!.includes(groupId)
                )
            );
        if (!has) return false;
    }
    if (scope.device_tags?.length) {
        if (!resource.tags?.length) return false;
        const has = scope.device_tags.some((t) => resource.tags!.includes(t));
        if (!has) return false;
    }
    if (!numberScopeMatches(scope.dashboard_ids, 'dashboard', resource))
        return false;
    if (!stringScopeMatches(scope.plugin_keys, 'plugin', resource))
        return false;
    if (!stringScopeMatches(scope.waiting_room_ids, 'waiting_room', resource))
        return false;
    if (
        !stringScopeMatches(scope.configuration_keys, 'configuration', resource)
    )
        return false;
    if (!numberScopeMatches(scope.report_ids, 'report', resource)) return false;
    if (!stringScopeMatches(scope.organization_ids, 'organization', resource))
        return false;
    if (!stringScopeMatches(scope.alert_ids, 'alert', resource)) return false;
    if (!stringScopeMatches(scope.notification_ids, 'notification', resource))
        return false;
    if (!stringScopeMatches(scope.integration_keys, 'integration', resource))
        return false;
    if (!stringScopeMatches(scope.automation_ids, 'automation', resource))
        return false;
    return true;
}

function isDeviceGroupResourceInScope(
    resource: ResourceRef,
    scopeGroupIds: readonly number[]
): boolean {
    return (
        (resource.type === 'group' || resource.type === 'device_group') &&
        scopeGroupIds.includes(Number(resource.id))
    );
}

// An id selector names one resource type. Ids of different types come from
// separate sequences, so an equal id of another type is never a match.
function stringScopeMatches(
    values: readonly string[] | undefined,
    selectorType: string,
    resource: ResourceRef
): boolean {
    if (!values?.length) return true;
    return (
        resource.type === selectorType && values.includes(String(resource.id))
    );
}

function numberScopeMatches(
    values: readonly number[] | undefined,
    selectorType: string,
    resource: ResourceRef
): boolean {
    if (!values?.length) return true;
    return (
        resource.type === selectorType && values.includes(Number(resource.id))
    );
}

export function actionInStatement(
    action: string,
    statementActions: string[]
): boolean {
    if (statementActions.includes(action) || statementActions.includes('*')) {
        return true;
    }
    const colonIdx = action.indexOf(':');
    if (colonIdx > 0) {
        const resource = action.slice(0, colonIdx);
        const verb = action.slice(colonIdx + 1);
        // Resource-side wildcard: "device:*" matches "device:read"
        if (statementActions.includes(`${resource}:*`)) return true;
        // Verb-side wildcard: "*:read" matches "device:read"
        if (statementActions.includes(`*:${verb}`)) return true;
    }
    return false;
}

// Parse "1.2.3.4/24" or "::1/128" into normalized parts. Returns null on malformed.
function parseCidr(
    cidr: string
): {addr: bigint; bits: number; v6: boolean} | null {
    const slash = cidr.indexOf('/');
    if (slash < 0) return null;
    const addrStr = cidr.slice(0, slash);
    const bits = Number.parseInt(cidr.slice(slash + 1), 10);
    if (!Number.isFinite(bits) || bits < 0) return null;
    const v6 = addrStr.includes(':');
    if (v6) {
        if (bits > 128) return null;
        const expanded = expandV6(addrStr);
        if (!expanded) return null;
        let addr = 0n;
        for (const part of expanded.split(':')) {
            const n = Number.parseInt(part, 16);
            if (!Number.isFinite(n) || n < 0 || n > 0xffff) return null;
            addr = (addr << 16n) | BigInt(n);
        }
        return {addr, bits, v6: true};
    }
    if (bits > 32) return null;
    const octets = addrStr.split('.');
    if (octets.length !== 4) return null;
    let addr = 0n;
    for (const o of octets) {
        const n = Number.parseInt(o, 10);
        if (!Number.isFinite(n) || n < 0 || n > 255) return null;
        addr = (addr << 8n) | BigInt(n);
    }
    return {addr, bits, v6: false};
}

function expandV6(s: string): string | null {
    const dz = s.indexOf('::');
    if (dz < 0) return s;
    const left = s.slice(0, dz).split(':').filter(Boolean);
    const right = s
        .slice(dz + 2)
        .split(':')
        .filter(Boolean);
    const fill = 8 - left.length - right.length;
    if (fill < 0) return null;
    return [...left, ...new Array(fill).fill('0'), ...right].join(':');
}

function ipMatchesCidr(ip: string, cidr: string): boolean {
    const target = parseCidr(`${ip}/${ip.includes(':') ? 128 : 32}`);
    const mask = parseCidr(cidr);
    if (!target || !mask) return false;
    if (target.v6 !== mask.v6) return false;
    const total = mask.v6 ? 128 : 32;
    const shift = BigInt(total - mask.bits);
    return target.addr >> shift === mask.addr >> shift;
}

export function conditionMatches(
    condition: StatementCondition | undefined,
    context: RequestContext | undefined
): boolean {
    if (!condition) return true;
    if (condition.mfa?.required && !context?.mfaPresent) return false;

    const cidrs = condition.ip?.cidrs;
    if (cidrs && cidrs.length > 0) {
        const ip = context?.sourceIp;
        if (!ip) return false;
        if (!cidrs.some((c) => ipMatchesCidr(ip, c))) return false;
    }

    const win = condition.time?.window;
    if (win) {
        const now = context?.now ?? Date.now();
        const start = Date.parse(win.start);
        const end = Date.parse(win.end);
        if (!Number.isFinite(start) || !Number.isFinite(end)) return false;
        if (now < start || now > end) return false;
    }
    return true;
}

/** An action on a resource type, without a resource. */
export interface ActionQuery {
    action: string;
    resourceType: string;
}

// Does a live statement name this action on this resource type in this
// context? Scope is not consulted: each caller says which scope counts.
export function statementCoversAction(
    statement: ResolvedStatement,
    query: ActionQuery,
    context?: RequestContext
): boolean {
    if (statementIsExpired(statement, context)) return false;
    // Action: must match `actions` AND not match `notActions` (NotAction = exception).
    if (!actionInStatement(query.action, statement.actions)) return false;
    if (
        statement.notActions &&
        statement.notActions.length > 0 &&
        actionInStatement(query.action, statement.notActions)
    ) {
        return false;
    }
    if (
        !statement.resourceTypes.includes(query.resourceType) &&
        !statement.resourceTypes.includes('*')
    ) {
        return false;
    }
    if (statement.notResourceTypes?.includes(query.resourceType)) {
        return false;
    }
    return conditionMatches(statement.condition, context);
}

function denyScopeReaches(scope: Scope, reach: DenyReach): boolean {
    if (reach === 'any') return true;
    if (reach === 'scope-all') return scope.all === true;
    return scopeMatches(scope, reach);
}

// The one Deny rule: a live Deny naming the action, whose scope reaches
// `reach`, refuses it. Every Allow loses to it.
export function denyRefuses(
    statements: readonly ResolvedStatement[],
    query: ActionQuery,
    reach: DenyReach,
    context?: RequestContext
): boolean {
    for (const statement of statements) {
        if (statement.effect !== 'Deny') continue;
        if (!denyScopeReaches(statement.scope, reach)) continue;
        if (statementCoversAction(statement, query, context)) return true;
    }
    return false;
}

export function statementMatches(
    statement: ResolvedStatement,
    action: string,
    resource: ResourceRef,
    context?: RequestContext
): boolean {
    return (
        statementCoversAction(
            statement,
            {action, resourceType: resource.type},
            context
        ) && scopeMatches(statement.scope, resource)
    );
}

export function statementIsExpired(
    statement: ResolvedStatement,
    context?: RequestContext
): boolean {
    return (
        statement.assignmentExpiresAt !== undefined &&
        statement.assignmentExpiresAt <= (context?.now ?? Date.now())
    );
}

export interface ActionDecision {
    decision: boolean;
    matchedAllowAssignmentIds: string[];
}

export function actionAllowedWithTrace(
    shape: EffectiveShape,
    action: string,
    resource: ResourceRef,
    context?: RequestContext
): ActionDecision {
    const query = {action, resourceType: resource.type};
    if (denyRefuses(shape.statements, query, resource, context)) {
        return {decision: false, matchedAllowAssignmentIds: []};
    }
    let allowed = false;
    const matchedAllowAssignmentIds: string[] = [];
    for (const statement of shape.statements) {
        if (statement.effect === 'Deny') continue;
        if (!statementCoversAction(statement, query, context)) continue;
        if (!scopeMatches(statement.scope, resource)) continue;
        allowed = true;
        if (statement.assignmentId) {
            matchedAllowAssignmentIds.push(statement.assignmentId);
        }
    }
    return {decision: allowed, matchedAllowAssignmentIds};
}

export function actionAllowed(
    shape: EffectiveShape,
    action: string,
    resource: ResourceRef,
    context?: RequestContext
): boolean {
    return actionAllowedWithTrace(shape, action, resource, context).decision;
}

// ─── Orchestration ────────────────────────────────────────────────

interface AssignmentTrace {
    statement: ResolvedStatement;
    source: AssignmentSource;
    persona: string;
    scope?: Scope;
}

/**
 * Assignments alone describe the user; JWT built-ins also apply when every assignment is Deny-only.
 */
export async function buildEffectiveShape(
    deps: Pick<ResolverDeps, 'db'>,
    userId: string,
    tenantId: string,
    builtInRoles: string[]
): Promise<EffectiveShape> {
    const traces = await collectAssignmentTraces(
        deps,
        userId,
        tenantId,
        builtInRoles
    );
    return {statements: traces.map((t) => t.statement)};
}

async function collectAssignmentTraces(
    deps: Pick<ResolverDeps, 'db'>,
    userId: string,
    tenantId: string,
    builtInRoles: string[]
): Promise<AssignmentTrace[]> {
    const traces: AssignmentTrace[] = [];
    const grants = await loadActiveGrants(deps.db, userId, tenantId);
    const onlyDenyAssignments = !grantsReplaceLoginRoles(grants);
    if (onlyDenyAssignments && builtInRoles.length > 0) {
        const builtIns = await deps.db.getSystemPersonas(builtInRoles);
        for (const persona of builtIns) {
            for (const statement of persona.statements) {
                traces.push({
                    statement: {
                        ...statement,
                        scope: {all: true},
                        source: 'built-in-jwt',
                        persona: persona.key
                    },
                    source: 'built-in-jwt',
                    persona: persona.key
                });
            }
        }
    }

    for (const {assignment, persona} of grants) {
        for (const statement of persona.statements) {
            traces.push({
                statement: {
                    ...statement,
                    scope: assignment.scope,
                    assignmentId: assignment.id,
                    assignmentExpiresAt: assignmentExpiresAtMs(assignment),
                    source:
                        assignment.subject_type === 'user_group'
                            ? 'group-assignment'
                            : 'user-assignment',
                    persona: persona.key,
                    subjectType: assignment.subject_type,
                    subjectId: assignment.subject_id,
                    grantorId: assignment.created_by ?? undefined
                },
                source:
                    assignment.subject_type === 'user_group'
                        ? 'group-assignment'
                        : 'user-assignment',
                persona: persona.key,
                scope: assignment.scope
            });
        }
    }

    return traces;
}

type GrantDb = Pick<
    ResolverDb,
    'getGroupsForUser' | 'getAssignmentsForSubjects' | 'getPersonasByIds'
>;

interface ActiveGrant {
    assignment: AssignmentRow;
    persona: PersonaRow;
}

// Live user and group assignments with their personas.
async function loadActiveGrants(
    db: GrantDb,
    userId: string,
    tenantId: string
): Promise<ActiveGrant[]> {
    // Step b + c: gather group + user assignments in one batch.
    const groupIds = await db.getGroupsForUser(userId, tenantId);
    const subjects: Array<{type: 'user' | 'user_group'; id: string}> = [
        {type: 'user', id: userId},
        ...groupIds.map((id) => ({type: 'user_group' as const, id}))
    ];
    const assignments = activeAssignments(
        await db.getAssignmentsForSubjects(tenantId, subjects)
    );

    // Step d: resolve persona shapes for assignments, attach scope per assignment.
    const uniquePersonaIds = Array.from(
        new Set(assignments.map((a) => a.persona_id))
    );
    const personaList =
        uniquePersonaIds.length > 0
            ? await db.getPersonasByIds(tenantId, uniquePersonaIds)
            : [];
    const personaById = new Map<string, PersonaRow>(
        personaList.map((p) => [p.id, p])
    );

    const grants: ActiveGrant[] = [];
    for (const assignment of assignments) {
        const persona = personaById.get(assignment.persona_id);
        if (persona) grants.push({assignment, persona});
    }
    return grants;
}

// A Deny removes only what it names; any other assignment, even an empty one, replaces the built-ins.
function grantsReplaceLoginRoles(grants: readonly ActiveGrant[]): boolean {
    return !grants.every(
        ({persona}) =>
            persona.statements.length > 0 &&
            persona.statements.every((statement) => statement.effect === 'Deny')
    );
}

// The resolver's own rule: true when the login roles no longer apply to this user.
export async function userAssignmentsReplaceLoginRoles(
    db: GrantDb,
    userId: string,
    tenantId: string
): Promise<boolean> {
    return grantsReplaceLoginRoles(
        await loadActiveGrants(db, userId, tenantId)
    );
}

function activeAssignments(assignments: AssignmentRow[]): AssignmentRow[] {
    const now = Date.now();
    return assignments.filter((assignment) => {
        const expiresAt = assignmentExpiresAtMs(assignment);
        return expiresAt === undefined || expiresAt > now;
    });
}

function assignmentExpiresAtMs(assignment: AssignmentRow): number | undefined {
    if (!assignment.expires_at) return undefined;
    const expiresAt = Date.parse(assignment.expires_at);
    return Number.isFinite(expiresAt) ? expiresAt : 0;
}

// L1 GET runs before shape build. Entries exist only when the set-side
// already cleared shapeHasExpiringAssignments; tenant-version bumps clear them,
// and the org access version read here retires any decision computed from
// older membership data, on every process that heard the change.
export async function check(
    deps: ResolverDeps,
    req: CheckRequest
): Promise<boolean> {
    const l1Key: L1DecisionKey = {
        tenantId: req.tenantId,
        userId: req.userId,
        action: req.action,
        resourceType: req.resource.type,
        resourceId: req.resource.id,
        contextKey: requestContextCacheKey(req.context)
    };
    // Read before any await, so a change that lands mid-check retires the entry.
    const accessVersion = getOrganizationAccessVersion(req.tenantId);
    const cached = deps.l1?.get(l1Key, accessVersion);
    if (cached !== undefined) {
        Observability.incrementCounter('authz_l1_hits');
        return cached;
    }
    Observability.incrementCounter('authz_l1_misses');
    const t0 = performance.now();
    const shape = await loadCachedEffectiveShape(deps, req);
    const {decision, matchedAllowAssignmentIds} = actionAllowedWithTrace(
        shape,
        req.action,
        req.resource,
        req.context
    );
    if (!shapeHasExpiringAssignments(shape)) {
        deps.l1?.set(l1Key, {decision, accessVersion});
    }
    if (matchedAllowAssignmentIds.length > 0) {
        readyAuthzResolverState().markMatchedAssignmentsUsed(deps, {
            tenantId: req.tenantId,
            assignmentIds: matchedAllowAssignmentIds
        });
    }
    Observability.recordDbTiming('authz.check', performance.now() - t0);
    return decision;
}

/** What AuthzResolverState offers its takers. */
export interface AuthzResolverStateContract
    extends Pick<
        AuthzResolverState,
        'markMatchedAssignmentsUsed' | 'warnL2ReadFailed' | 'warnL2WriteFailed'
    > {}

/** The resolver's process-wide state: the recent-use marks and its logger. */
@Injectable()
export class AuthzResolverState implements AuthzResolverStateContract {
    private readonly logger = getLogger('authz-resolver');

    // last_used_at feeds a days-long "unused assignment" report, so one write per
    // assignment per minute per process loses nothing and spares a write per check.
    private readonly recentlyMarkedAssignments = new BoundedMap<string, true>({
        maxSize: ASSIGNMENT_USE_MARK_MAX_KEYS,
        ttlMs: ASSIGNMENT_USE_MARK_INTERVAL_MS
    });

    constructor(
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    markMatchedAssignmentsUsed(
        deps: ResolverDeps,
        input: {tenantId: string; assignmentIds: string[]}
    ): void {
        const due = input.assignmentIds.filter(
            (id) =>
                !this.recentlyMarkedAssignments.has(
                    assignmentUseKey(input.tenantId, id)
                )
        );
        if (due.length === 0) return;
        for (const id of due) {
            this.recentlyMarkedAssignments.set(
                assignmentUseKey(input.tenantId, id),
                true
            );
        }
        // Best-effort telemetry. The authorization decision has already been made.
        void this.markMatchedAssignmentsUsedAsync(deps, {
            tenantId: input.tenantId,
            assignmentIds: due
        });
    }

    private async markMatchedAssignmentsUsedAsync(
        deps: ResolverDeps,
        input: {tenantId: string; assignmentIds: string[]}
    ): Promise<void> {
        try {
            await deps.db.markAssignmentsUsed(
                input.tenantId,
                input.assignmentIds
            );
        } catch (error) {
            // Forget the mark so a later check writes it again.
            for (const id of input.assignmentIds) {
                this.recentlyMarkedAssignments.delete(
                    assignmentUseKey(input.tenantId, id)
                );
            }
            this.observabilityRecorder.incrementCounter(
                'authz_mark_used_failures'
            );
            this.logger.warn('markAssignmentsUsed failed', {err: error});
        }
    }

    warnL2ReadFailed(error: unknown): void {
        this.logger.warn('authz L2 read failed, building from database', {
            err: error
        });
    }

    warnL2WriteFailed(error: unknown): void {
        this.logger.warn('authz L2 write failed', {err: error});
    }
}

function assignmentUseKey(tenantId: string, assignmentId: string): string {
    return `${tenantId}|${assignmentId}`;
}

function shapeHasExpiringAssignments(shape: EffectiveShape): boolean {
    return shape.statements.some(
        (statement) => statement.assignmentExpiresAt !== undefined
    );
}

/**
 * Simulate — like check() but returns which assignments matched.
 */
export async function simulate(
    deps: ResolverDeps,
    req: CheckRequest
): Promise<SimulationResult> {
    const traces = await collectAssignmentTraces(
        deps,
        req.userId,
        req.tenantId,
        req.builtInRoles
    );
    const matched: SimulationResult['matchedBy'] = [];
    for (const t of traces) {
        if (
            statementMatches(t.statement, req.action, req.resource, req.context)
        ) {
            matched.push({
                source: t.source,
                persona: t.persona,
                scope: t.scope
            });
        }
    }
    return {
        decision: actionAllowed(
            {statements: traces.map((t) => t.statement)},
            req.action,
            req.resource,
            req.context
        ),
        matchedBy: matched
    };
}

// Mirrors scopeMatches: AND across populated selectors. Empty selector =
// "no constraint on this dimension". Two selectors set means intersection.
async function expandScopeToDeviceIds(
    deps: ResolverDeps,
    tenantId: string,
    scope: Scope
): Promise<Set<string>> {
    if (scope.all === true) {
        return new Set(await deps.db.getAllDeviceIdsForTenant(tenantId));
    }
    const sets: Set<string>[] = [];
    if (scope.device_ids?.length) sets.push(new Set(scope.device_ids));
    if (scope.location_ids?.length) {
        sets.push(
            new Set(
                await deps.db.getDeviceIdsByLocations(
                    tenantId,
                    scope.location_ids
                )
            )
        );
    }
    if (scope.device_group_ids?.length) {
        sets.push(
            new Set(
                await deps.db.getDeviceIdsByDeviceGroups(
                    tenantId,
                    scope.device_group_ids
                )
            )
        );
    }
    if (scope.device_tags?.length) {
        sets.push(
            new Set(
                await deps.db.getDeviceIdsByTags(tenantId, scope.device_tags)
            )
        );
    }
    if (sets.length === 0) return new Set();
    let result = sets[0];
    for (let i = 1; i < sets.length; i++) {
        const next = new Set<string>();
        for (const id of result) if (sets[i].has(id)) next.add(id);
        result = next;
    }
    return result;
}

/**
 * Allow-set ∪ across matching Allow statements, then Deny-set subtracted.
 * Honors actions/notActions/resourceTypes/notResourceTypes and condition.
 */
export async function listAccessibleDevices(
    deps: ResolverDeps,
    userId: string,
    tenantId: string,
    builtInRoles: string[],
    action: string,
    context?: RequestContext
): Promise<string[]> {
    const traces = await collectAssignmentTraces(
        deps,
        userId,
        tenantId,
        builtInRoles
    );

    const query = {action, resourceType: 'device'};
    const statements = traces.map((t) => t.statement);
    const allowed = new Set<string>();
    for (const statement of statements) {
        if (statement.effect === 'Deny') continue;
        if (!statementCoversAction(statement, query, context)) continue;
        if (!scopeIsExplicit(statement.scope)) continue;
        for (const id of await expandScopeToDeviceIds(
            deps,
            tenantId,
            statement.scope
        )) {
            allowed.add(id);
        }
    }
    if (allowed.size === 0) return [];

    const membership = await denyMembership(deps, {
        tenantId,
        statements,
        query,
        context
    });
    return Array.from(allowed).filter(
        (id) =>
            !denyRefuses(statements, query, membership.resourceOf(id), context)
    );
}

interface DeviceMembership {
    resourceOf(deviceId: string): ResourceRef;
}

// Which of the places, groups and tags the Denies name each device sits in,
// so the one Deny rule can judge the device as a resource.
async function denyMembership(
    deps: ResolverDeps,
    input: {
        tenantId: string;
        statements: readonly ResolvedStatement[];
        query: ActionQuery;
        context?: RequestContext;
    }
): Promise<DeviceMembership> {
    const places = new Map<string, number[]>();
    const groups = new Map<string, number[]>();
    const tags = new Map<string, string[]>();
    const named = {
        places: new Set<number>(),
        groups: new Set<number>(),
        tags: new Set<string>()
    };
    for (const statement of input.statements) {
        if (statement.effect !== 'Deny') continue;
        if (!statementCoversAction(statement, input.query, input.context))
            continue;
        for (const id of statement.scope.location_ids ?? [])
            named.places.add(id);
        for (const id of statement.scope.device_group_ids ?? [])
            named.groups.add(id);
        for (const tag of statement.scope.device_tags ?? [])
            named.tags.add(tag);
    }
    for (const place of named.places) {
        for (const id of await deps.db.getDeviceIdsByLocations(input.tenantId, [
            place
        ])) {
            appendTo(places, id, place);
        }
    }
    for (const group of named.groups) {
        for (const id of await deps.db.getDeviceIdsByDeviceGroups(
            input.tenantId,
            [group]
        )) {
            appendTo(groups, id, group);
        }
    }
    for (const tag of named.tags) {
        for (const id of await deps.db.getDeviceIdsByTags(input.tenantId, [
            tag
        ])) {
            appendTo(tags, id, tag);
        }
    }
    return {
        resourceOf: (deviceId) => ({
            type: 'device',
            id: deviceId,
            locationIds: places.get(deviceId) ?? [],
            deviceGroupIds: groups.get(deviceId) ?? [],
            tags: tags.get(deviceId) ?? []
        })
    };
}

function appendTo<T>(index: Map<string, T[]>, key: string, value: T): void {
    const list = index.get(key);
    if (list) list.push(value);
    else index.set(key, [value]);
}

// ─── Internal: cache hierarchy for shape ──────────────────────────

// Treat a zero (Redis-flushed) counter as missing and seed it from the
// durable shadow column. Without this, all cached entries with version >= 0
// would be served as fresh after a Redis wipe.
async function resolveTenantVersion(
    deps: ResolverDeps,
    tenantId: string
): Promise<number> {
    const v = await deps.cache.getVersion(tenantId);
    if (v > 0) return v;
    const durable = await deps.db.getDurableTenantVersion(tenantId);
    if (durable <= 0) return 0;
    return deps.cache.seedVersionIfMissing(tenantId, durable);
}

export interface ShapeRequest {
    userId: string;
    tenantId: string;
    builtInRoles: string[];
}

// Version-keyed L2 read; rebuilds only when the tenant version or roles move.
export async function loadCachedEffectiveShape(
    deps: ResolverDeps,
    req: ShapeRequest
): Promise<EffectiveShape> {
    const rolesHash = hashRoles(req.builtInRoles);
    let cached: CachedEffectiveShape | null;
    let tenantVersion: number;
    try {
        cached = await deps.cache.getEffective(req.userId, req.tenantId);
        tenantVersion = await resolveTenantVersion(deps, req.tenantId);
    } catch (error) {
        // A cache outage must not deny every check; the database stays the truth.
        readyAuthzResolverState().warnL2ReadFailed(error);
        return buildEffectiveShape(
            deps,
            req.userId,
            req.tenantId,
            req.builtInRoles
        );
    }
    // Rolehash mismatch = Zitadel grant changed without an FM authz
    // bump; rebuild instead of serving stale shape.
    // Equality, not >=: an expired version key restarts below older entries.
    if (
        cached &&
        cached.version === tenantVersion &&
        cached.rolesHash === rolesHash
    ) {
        Observability.incrementCounter('authz_l2_hits');
        return cached.shape;
    }
    Observability.incrementCounter('authz_l2_misses');
    const shape = await buildEffectiveShape(
        deps,
        req.userId,
        req.tenantId,
        req.builtInRoles
    );
    try {
        await deps.cache.setEffective(
            req.userId,
            req.tenantId,
            tenantVersion,
            shape,
            rolesHash,
            ttlSecondsUntilEarliestExpiry(shape)
        );
    } catch (error) {
        readyAuthzResolverState().warnL2WriteFailed(error);
    }
    return shape;
}

function ttlSecondsUntilEarliestExpiry(
    shape: EffectiveShape
): number | undefined {
    const expiries = shape.statements
        .map((statement) => statement.assignmentExpiresAt)
        .filter((expiresAt): expiresAt is number => expiresAt !== undefined);
    if (expiries.length === 0) return undefined;
    const millisecondsUntilExpiry = Math.min(...expiries) - Date.now();
    return Math.max(1, Math.ceil(millisecondsUntilExpiry / 1000));
}
