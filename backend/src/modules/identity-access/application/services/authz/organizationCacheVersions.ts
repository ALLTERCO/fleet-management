import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../../platform/config/tuning';
import {BoundedMap} from '../../../../../platform/shared/services/boundedMap';
import {readyOrganizationCacheVersions} from '../ports/organizationCacheVersions.slot';

/** What OrganizationCacheVersions offers its takers. */
export interface OrganizationCacheVersionsContract
    extends Pick<
        OrganizationCacheVersions,
        | 'getOrganizationAccessVersion'
        | 'bumpOrganizationAccessVersion'
        | 'getOrganizationAccessVersionOrgCount'
        | 'getDeviceGroupMetadataVersion'
        | 'bumpDeviceGroupMetadataVersion'
        | 'getDeviceGroupMetadataVersionOrgCount'
    > {}

@Injectable()
export class OrganizationCacheVersions
    implements OrganizationCacheVersionsContract
{
    // Organization access changes and device group-metadata changes are different
    // cache domains. Device inventory, ownership, location, tag, or authorization
    // mutations must invalidate accessible-device shapes without discarding
    // unchanged group names for every device in the organization.
    //
    // Bounded LRU eviction returns a missing version to zero. That can only cause a
    // conservative cache rebuild because cache entries also store the version they
    // observed.
    private readonly organizationAccessVersionByOrg = new BoundedMap<
        string,
        number
    >({
        maxSize: tuning.redis.organizationVersionCacheMax
    });

    private readonly deviceGroupMetadataVersionByOrg = new BoundedMap<
        string,
        number
    >({
        maxSize: tuning.redis.organizationVersionCacheMax
    });

    getOrganizationAccessVersion(orgId: string): number {
        return this.organizationAccessVersionByOrg.get(orgId) ?? 0;
    }

    bumpOrganizationAccessVersion(orgId: string): void {
        this.organizationAccessVersionByOrg.set(
            orgId,
            (this.organizationAccessVersionByOrg.get(orgId) ?? 0) + 1
        );
    }

    getOrganizationAccessVersionOrgCount(): number {
        return this.organizationAccessVersionByOrg.size;
    }

    getDeviceGroupMetadataVersion(orgId: string): number {
        return this.deviceGroupMetadataVersionByOrg.get(orgId) ?? 0;
    }

    bumpDeviceGroupMetadataVersion(orgId: string): void {
        this.deviceGroupMetadataVersionByOrg.set(
            orgId,
            (this.deviceGroupMetadataVersionByOrg.get(orgId) ?? 0) + 1
        );
    }

    getDeviceGroupMetadataVersionOrgCount(): number {
        return this.deviceGroupMetadataVersionByOrg.size;
    }
}

export function getOrganizationAccessVersion(orgId: string): number {
    return readyOrganizationCacheVersions().getOrganizationAccessVersion(orgId);
}

export function bumpOrganizationAccessVersion(orgId: string): void {
    readyOrganizationCacheVersions().bumpOrganizationAccessVersion(orgId);
}

export function getOrganizationAccessVersionOrgCount(): number {
    return readyOrganizationCacheVersions().getOrganizationAccessVersionOrgCount();
}

export function getDeviceGroupMetadataVersion(orgId: string): number {
    return readyOrganizationCacheVersions().getDeviceGroupMetadataVersion(
        orgId
    );
}

export function bumpDeviceGroupMetadataVersion(orgId: string): void {
    readyOrganizationCacheVersions().bumpDeviceGroupMetadataVersion(orgId);
}

export function getDeviceGroupMetadataVersionOrgCount(): number {
    return readyOrganizationCacheVersions().getDeviceGroupMetadataVersionOrgCount();
}
