// Places include the places inside them, as the event nodes do; membership is read once per org per cache window.

import {DevicesReadsFacade} from '@modules/devices/public/facade/devices.reads.facade';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {
    listLocationParents,
    listOrgDevices
} from '@platform/database/PostgresProvider';
import {getLogger} from '@platform/shared/services/logging/logger';

import {
    devicesInScope,
    needsMembership
} from '../../utils/automationFlowScopeMembers.util';
import {directScopeDevices} from '../../utils/nodeRed/flowDeviceIds.utils';

import type {
    NodeTargetScope,
    ScopeResolver
} from '../../types/automationFlowDeviceIds.types';
import type {FleetMembership} from '../../types/automationFlowScopeMembers.types';

type MembershipLoader = (organizationId: string) => Promise<FleetMembership>;

interface CacheEntry {
    value: Promise<FleetMembership>;
    expiresAt: number;
}

/** What FlowScopeMembers offers its takers. */
interface FlowScopeMembersContract
    extends Pick<
        FlowScopeMembers,
        'scopeResolverFor' | 'setMembershipLoaderForTests'
    > {}

@Injectable()
export class FlowScopeMembers implements FlowScopeMembersContract {
    private readonly logger = getLogger('node-red-flow-scope');

    private readonly cache = new Map<string, CacheEntry>();

    private readonly loadDefault: MembershipLoader = (organizationId) =>
        FlowScopeMembers.loadFleetMembership(
            organizationId,
            this.devicesHelpers
        );

    private loader: MembershipLoader = this.loadDefault;

    constructor(private readonly devicesHelpers: DevicesReadsFacade) {}

    /** A resolver for these scopes; loads membership only when one needs it. */
    async scopeResolverFor(input: {
        organizationId: string | undefined;
        scopes: readonly NodeTargetScope[];
    }): Promise<ScopeResolver> {
        const organizationId = input.organizationId;
        if (!organizationId || !input.scopes.some(needsMembership)) {
            return directScopeDevices;
        }
        const membership = await this.readMembershipSafely(organizationId);
        if (!membership) return directScopeDevices;
        return (scope) => devicesInScope(scope, membership);
    }

    // A failed read must not break a device page; direct ids still show.
    private async readMembershipSafely(
        organizationId: string
    ): Promise<FleetMembership | null> {
        try {
            return await this.cachedMembership(organizationId);
        } catch (error) {
            this.logger.warn(
                'Could not read group, place and tag members for Node-RED flows; only devices named directly are shown',
                {err: error}
            );
            return null;
        }
    }

    private cachedMembership(organizationId: string): Promise<FleetMembership> {
        const hit = this.cache.get(organizationId);
        if (hit && hit.expiresAt > Date.now()) return hit.value;
        const entry: CacheEntry = {
            value: this.loader(organizationId),
            expiresAt: Date.now() + tuning.nodeRed.flowCacheMs
        };
        this.cache.set(organizationId, entry);
        entry.value.catch(() => this.forgetFailedEntry(organizationId, entry));
        return entry.value;
    }

    private forgetFailedEntry(organizationId: string, entry: CacheEntry): void {
        if (this.cache.get(organizationId) === entry)
            this.cache.delete(organizationId);
    }

    /** Test seam: swap the membership reader and forget cached answers. */
    setMembershipLoaderForTests(next: MembershipLoader | null): void {
        this.loader = next ?? this.loadDefault;
        this.cache.clear();
    }

    private static async loadFleetMembership(
        organizationId: string,
        devicesHelpers: DevicesReadsFacade
    ): Promise<FleetMembership> {
        const [rows, parents, allDeviceIds] = await Promise.all([
            devicesHelpers.readDeviceMemberships(organizationId),
            listLocationParents(organizationId),
            listOrgDevices(organizationId)
        ]);
        return {
            members: rows.map((row) => ({
                deviceId: row.subject_id,
                groupIds: row.group_ids ?? [],
                locationId: row.location_id ?? null,
                tagKeys: row.tag_keys ?? []
            })),
            locationParents: new Map(
                parents.map((row) => [row.id, row.parent_location_id])
            ),
            allDeviceIds
        };
    }
}
