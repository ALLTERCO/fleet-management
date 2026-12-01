import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../../platform/config/tuning';
import {
    listDeviceMemberships,
    listGroupDeviceMemberships,
    listGroupLocationAssignments,
    listLocationParents,
    listOrgDevices
} from '../../../../../platform/database/PostgresProvider';
import {BoundedMap} from '../../../../../platform/shared/services/boundedMap';
import {withTimeout} from '../../../../../platform/shared/services/withTimeout';
import {
    createOrgMembership,
    type OrgMembershipIndex
} from '../../utils/authz/identityAccess.orgMembership.util';
import {getOrganizationAccessVersion} from './organizationCacheVersions';

// LRU per-org access cache (groups + device/location/tag indexes).
export interface AccessCacheEntry {
    deviceToGroups: Map<string, Set<number>>;
    deviceToLocation: Map<string, number>;
    deviceToTags: Map<string, Set<number>>;
    deviceToTagKeys: Map<string, Set<string>>;
    locationParents: Map<number, number | null>;
    // Source-of-truth shellyID set for this org. Bounds `scope: 'ALL'`
    // and admin checks to the caller's own org.
    orgDeviceIds: ReadonlySet<string>;
    version: number;
    // Routing only. Loaded on first use, apart from the authorization data,
    // so a slow or failing read of it never delays a permission check.
    membership?: OrgMembershipIndex;
    membershipLoad?: Promise<OrgMembershipIndex>;
    membershipFailure?: {at: number; error: unknown};
}

/** What OrgAccessCache offers its takers. */
export interface OrgAccessCacheContract
    extends Pick<
        OrgAccessCache,
        | 'readOrgMembership'
        | 'loadOrgMembership'
        | 'cachedAccess'
        | 'touchAccessCache'
        | 'rebuildOrgAccess'
    > {}

@Injectable()
export class OrgAccessCache implements OrgAccessCacheContract {
    private readonly sharedAccessDataByOrg = new Map<
        string,
        AccessCacheEntry
    >();

    // Dedupes concurrent rebuilds per org and version, so a caller never gets data
    // older than the version it asked for; capped so a stuck rebuild can't leak.
    private readonly orgRebuildPromises = new BoundedMap<
        string,
        Promise<AccessCacheEntry>
    >({
        maxSize: tuning.redis.groupCacheMaxOrgs,
        ttlMs: 120_000
    });

    private readonly WARM_UP_TIMEOUT_MS = 30_000;

    // A failed membership read is not retried sooner, so a slow database costs one
    // wait per window, not one per alert.
    private readonly MEMBERSHIP_RETRY_MS = 5_000;

    /** The cached access data of an org, whatever its version. */
    cachedAccess(orgId: string): AccessCacheEntry | undefined {
        return this.sharedAccessDataByOrg.get(orgId);
    }

    /** Membership for an org; fresh until the access version moves, as authorization is. */
    readOrgMembership(orgId: string): OrgMembershipIndex | undefined {
        const cached = this.sharedAccessDataByOrg.get(orgId);
        if (!cached || cached.version !== getOrganizationAccessVersion(orgId)) {
            return undefined;
        }
        this.touchAccessCache(orgId, cached);
        return cached.membership;
    }

    /** Loads once per org and version; concurrent callers share the load. */
    async loadOrgMembership(orgId: string): Promise<OrgMembershipIndex> {
        const version = getOrganizationAccessVersion(orgId);
        const cached = this.sharedAccessDataByOrg.get(orgId);
        const entry =
            cached && cached.version === version
                ? cached
                : await this.rebuildOrgAccess(orgId, version);
        return entry.membership ?? this.loadGroupPlaces(orgId, entry);
    }

    private loadGroupPlaces(
        orgId: string,
        entry: AccessCacheEntry
    ): Promise<OrgMembershipIndex> {
        const failure = entry.membershipFailure;
        if (failure && Date.now() - failure.at < this.MEMBERSHIP_RETRY_MS) {
            return Promise.reject(failure.error);
        }
        entry.membershipLoad ??= withTimeout(
            () => listGroupLocationAssignments(orgId),
            this.WARM_UP_TIMEOUT_MS,
            'listGroupLocationAssignments'
        )
            .then((rows) => {
                const groupToLocation = new Map<number, number>();
                for (const row of rows) {
                    groupToLocation.set(row.group_id, row.location_id);
                }
                const index = createOrgMembership({
                    deviceToGroups: entry.deviceToGroups,
                    deviceToLocation: entry.deviceToLocation,
                    groupToLocation,
                    locationParents: entry.locationParents
                });
                entry.membership = index;
                entry.membershipFailure = undefined;
                return index;
            })
            .catch((error: unknown) => {
                entry.membershipFailure = {at: Date.now(), error};
                throw error;
            })
            .finally(() => {
                entry.membershipLoad = undefined;
            });
        return entry.membershipLoad;
    }

    rebuildOrgAccess(
        orgKey: string,
        version: number
    ): Promise<AccessCacheEntry> {
        const key = `${orgKey}|${version}`;
        let rebuild = this.orgRebuildPromises.get(key);
        if (!rebuild) {
            rebuild = this.fetchAndCacheOrgAccess(orgKey, version).finally(() =>
                this.orgRebuildPromises.delete(key)
            );
            this.orgRebuildPromises.set(key, rebuild);
        }
        return rebuild;
    }

    touchAccessCache(orgId: string, entry: AccessCacheEntry): void {
        this.sharedAccessDataByOrg.delete(orgId);
        this.sharedAccessDataByOrg.set(orgId, entry);
        while (
            this.sharedAccessDataByOrg.size > tuning.redis.groupCacheMaxOrgs
        ) {
            const oldest = this.sharedAccessDataByOrg.keys().next().value;
            if (oldest === undefined) break;
            this.sharedAccessDataByOrg.delete(oldest);
        }
    }

    private async indexGroups(
        orgKey: string
    ): Promise<Map<string, Set<number>>> {
        const groupIdx = new Map<string, Set<number>>();
        const memberships = await listGroupDeviceMemberships(orgKey);
        for (const m of memberships) {
            let s = groupIdx.get(m.subject_id);
            if (!s) {
                s = new Set();
                groupIdx.set(m.subject_id, s);
            }
            s.add(m.group_id);
        }
        return groupIdx;
    }

    private loadAccessRows(orgKey: string) {
        return Promise.all([
            withTimeout(
                () => listDeviceMemberships(orgKey),
                this.WARM_UP_TIMEOUT_MS,
                'listDeviceMemberships'
            ),
            withTimeout(
                () => listLocationParents(orgKey),
                this.WARM_UP_TIMEOUT_MS,
                'listLocationParents'
            ),
            withTimeout(
                () => listOrgDevices(orgKey),
                this.WARM_UP_TIMEOUT_MS,
                'listOrgDevices'
            )
        ]);
    }

    /** Fetches org membership data from DB and writes it into the shared access cache. */
    private async fetchAndCacheOrgAccess(
        orgKey: string,
        version: number
    ): Promise<AccessCacheEntry> {
        const groupIdx = await this.indexGroups(orgKey);

        const locationIdx = new Map<string, number>();
        const tagIdx = new Map<string, Set<number>>();
        const tagKeyIdx = new Map<string, Set<string>>();
        const locationParents = new Map<number, number | null>();

        const [deviceMemberships, parentRows, orgDeviceList] =
            await this.loadAccessRows(orgKey);

        for (const row of deviceMemberships) {
            if (typeof row.location_id === 'number') {
                locationIdx.set(row.subject_id, row.location_id);
            }
            if (Array.isArray(row.tag_ids) && row.tag_ids.length > 0) {
                tagIdx.set(row.subject_id, new Set(row.tag_ids));
            }
            if (Array.isArray(row.tag_keys) && row.tag_keys.length > 0) {
                tagKeyIdx.set(row.subject_id, new Set(row.tag_keys));
            }
        }
        for (const row of parentRows) {
            locationParents.set(row.id, row.parent_location_id ?? null);
        }

        const entry: AccessCacheEntry = {
            deviceToGroups: groupIdx,
            deviceToLocation: locationIdx,
            deviceToTags: tagIdx,
            deviceToTagKeys: tagKeyIdx,
            locationParents,
            orgDeviceIds: new Set(orgDeviceList),
            version
        };
        // A load that finished after a newer version began must not replace it.
        if (version === getOrganizationAccessVersion(orgKey)) {
            this.touchAccessCache(orgKey, entry);
        }
        return entry;
    }
}
