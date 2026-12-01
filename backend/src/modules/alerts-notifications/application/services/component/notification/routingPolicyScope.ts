// A policy with no selector, or a type without an id, applies to every alert.

import {callMethod} from '../../../../../../platform/database/PostgresProvider';
import {
    type AccessibleReach,
    intersectReach
} from '../../../../../../platform/rpc/reach';
import RpcError from '../../../../../../platform/rpc/types/RpcError';
import {
    readPolicyTargets,
    readPositiveInteger
} from '../../../utils/notification/contactPoints';
import {readResourceSelector} from '../../notification/matchers';

import type {Caller} from '../../../../../../platform/rpc/Caller';
import type {ComponentName} from '../../../../../../types/api/permissions';

/** What a routing read or write may name; null = a tenant-wide notification grant. */
export async function routingReach(
    sender: Caller,
    operation: 'read' | 'update' | 'delete'
): Promise<AccessibleReach | null> {
    const granted = await sender.reachForOperation('notifications', operation);
    if (granted === null) return null;
    // Same rule as alert writes: only what the caller can also read.
    return intersectReach(await sender.accessibleReach(), granted);
}

/** Every selector set (new, stored, parent, children) must stay inside reach. */
export function routingSelectorsWithin(
    reach: AccessibleReach | null,
    selectorSets: readonly (readonly unknown[])[]
): boolean {
    if (reach === null) return true;
    return selectorSets.every(
        (selectors) =>
            selectors.length > 0 &&
            selectors.every((selector) => selectorWithin(reach, selector))
    );
}

function selectorWithin(reach: AccessibleReach, selector: unknown): boolean {
    const {type, id} = readResourceSelector(selector);
    if (!id) return false;
    if (type === 'device') return reach.deviceIds.has(id);
    const numericId = readPositiveInteger(id);
    if (numericId === null) return false;
    if (type === 'location') return reach.locationIds.has(numericId);
    if (type === 'group') return reach.groupIds.has(numericId);
    return false;
}

interface NamedTarget {
    resourceType: 'channel' | 'destination_group';
    id: number;
    readAs: ComponentName;
    existingIdsMethod: string;
}

// Bounds the reads of one save; a request may name more ids than anyone routes to.
const MAX_POLICY_TARGETS = 100;

// Save-time check; an unknown id is hidden from callers who cannot read all.
export async function assertContactPointsUsable(input: {
    sender: Caller;
    organizationId: string;
    policy: {contactPoints: unknown[]; escalationStages: unknown[]};
}): Promise<void> {
    const targets = readPolicyTargets(input.policy);
    const named: NamedTarget[] = [
        ...targets.channelIds.map((id) => ({
            resourceType: 'channel' as const,
            id,
            readAs: 'integrations' as const,
            existingIdsMethod: 'notifications.fn_channel_existing_ids'
        })),
        ...targets.destinationGroupIds.map((id) => ({
            resourceType: 'destination_group' as const,
            id,
            readAs: 'notifications' as const,
            existingIdsMethod: 'notifications.fn_destination_existing_ids'
        }))
    ];
    if (named.length > MAX_POLICY_TARGETS) {
        throw RpcError.InvalidParams(
            `a policy may name at most ${MAX_POLICY_TARGETS} channels and destination groups`
        );
    }
    for (const type of ['channel', 'destination_group'] as const) {
        const ofType = named.filter((target) => target.resourceType === type);
        if (ofType.length === 0) continue;
        const existing = await existingIds(input.organizationId, ofType);
        const missing = ofType.find((target) => !existing.has(target.id));
        if (!missing) continue;
        const readsAll =
            (await input.sender.reachForOperation(missing.readAs, 'read')) ===
            null;
        throw readsAll
            ? RpcError.NotFound(type, missing.id)
            : RpcError.PermissionDenied(input.sender.isAuthenticated());
    }
    // Ids are proven in this tenant above; the grant check needs no per-id tenant query.
    for (const target of named) {
        const allowed = await input.sender.evaluateComponentPermissionAsync({
            component: target.readAs,
            operation: 'read',
            itemId: target.id
        });
        if (!allowed) {
            throw RpcError.PermissionDenied(input.sender.isAuthenticated());
        }
    }
}

async function existingIds(
    organizationId: string,
    targets: readonly NamedTarget[]
): Promise<Set<number>> {
    const result = await callMethod(targets[0].existingIdsMethod, {
        p_organization_id: organizationId,
        p_ids: targets.map((target) => target.id)
    });
    return new Set(
        (result?.rows ?? []).map((row: {id: unknown}) => Number(row.id))
    );
}
