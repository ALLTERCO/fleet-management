import {
    loadOrgMembership,
    readOrgMembership
} from '../ports/routingMembership.slot';
import {
    type MatchableResource,
    type ResourceMemberships,
    selectorsNeedMemberships
} from './matchers';

import type {OrgMembershipIndex} from '../../../../identity-access/public/types/identityAccess.types';
import type {StoredRoutingPolicy} from './RoutingPolicyStore';

/** A device's places and groups, asked of the org index; no copies. */
class DeviceMemberships implements ResourceMemberships {
    // Worked out once per alert, on the first place question.
    private places: ReadonlySet<number> | undefined;

    constructor(
        private readonly index: OrgMembershipIndex,
        private readonly shellyId: string
    ) {}

    inGroup(groupId: number): boolean {
        return this.index.deviceInGroup(this.shellyId, groupId);
    }

    inLocation(locationId: number): boolean {
        this.places ??= this.index.deviceLocations(this.shellyId);
        return this.places.has(locationId);
    }
}

// An entity sits where its gateway device sits; the org id must be server side.
export async function resolveRoutingResource(input: {
    organizationId: string;
    resource: {type: string; id: string} | undefined;
    hostDeviceId?: string;
    policies: readonly Pick<
        StoredRoutingPolicy,
        'enabled' | 'resourceSelectors'
    >[];
}): Promise<MatchableResource | undefined> {
    const {resource} = input;
    const placedAs =
        resource?.type === 'device' ? resource.id : input.hostDeviceId;
    const placed = resource?.type === 'device' || resource?.type === 'entity';
    if (!resource || !placed || !placedAs) return resource;
    if (!policiesNeedMemberships(input.policies)) return resource;
    const index =
        readOrgMembership(input.organizationId) ??
        (await loadOrgMembership(input.organizationId));
    return {
        ...resource,
        memberships: new DeviceMemberships(index, placedAs)
    };
}

function policiesNeedMemberships(
    policies: readonly Pick<
        StoredRoutingPolicy,
        'enabled' | 'resourceSelectors'
    >[]
): boolean {
    for (const policy of policies) {
        if (
            policy.enabled &&
            selectorsNeedMemberships(policy.resourceSelectors)
        ) {
            return true;
        }
    }
    return false;
}
