import type {ComponentName, CrudOperation} from '../../types/api/permissions';
import type {DenyReach} from './types';

export interface ComponentPermissionRequest {
    component: ComponentName;
    operation: CrudOperation;
    itemId?: string | number;
    // Where the item lives, so a location grant can reach it.
    locationId?: number;
}

/** What a caller's scoped reads reach. See Caller.accessibleReach(). */
export interface AccessibleReach {
    deviceIds: ReadonlySet<string>;
    locationIds: ReadonlySet<number>;
    groupIds: ReadonlySet<number>;
    tagIds: ReadonlySet<number>;
}

// Pure: does this Allow statement grant `query.action` on `query.resourceType`
// given the session context? Extracted from #hasAnyAllow so the per-statement
// check is unit-testable in isolation.
export interface StatementGrantQuery {
    action: string;
    resourceType: string;
}

export type DenyScope = Extract<DenyReach, 'scope-all' | 'any'>;

export interface ScopeAllOptions {
    // Who holds the grant without a statement: 'none' means nobody, not even trusted.
    implicitHolder: 'none' | 'platform-admin' | 'cross-org-admin';
    // 'refuse' for work a bounded key must never do; 'applied' trusts the shape it already narrowed.
    credentialBoundary: 'applied' | 'refuse';
    // 'any' makes a Deny of any scope win, 'scope-all' only a tenant-wide one.
    denyScope: DenyScope;
}

// What both reaches cover; null is unrestricted. Exact for the alert reach
// test, which checks each alert against one dimension only.
export function intersectReach(
    left: AccessibleReach | null,
    right: AccessibleReach | null
): AccessibleReach | null {
    if (left === null) return right;
    if (right === null) return left;
    return {
        deviceIds: intersectSet(left.deviceIds, right.deviceIds),
        locationIds: intersectSet(left.locationIds, right.locationIds),
        groupIds: intersectSet(left.groupIds, right.groupIds),
        tagIds: intersectSet(left.tagIds, right.tagIds)
    };
}

function intersectSet<T>(left: ReadonlySet<T>, right: ReadonlySet<T>): Set<T> {
    return new Set([...left].filter((value) => right.has(value)));
}
