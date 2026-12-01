import {
    GROUP_MEMBER_SUBJECT_TYPES,
    GROUP_TYPE_LABELS,
    GROUP_TYPES
} from '@contracts/group';
import {
    LOCATION_KIND_LABELS,
    LOCATION_KINDS,
    LOCATION_SUBJECT_TYPES
} from '@contracts/location';
import {TAG_SUBJECT_TYPES} from '@contracts/tag';
import {identityAccess} from '@modules/identity-access/public/facade/identityAccess.facade';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import {callMethod, extractScalar} from '@platform/database/PostgresProvider';
import {getLogger} from '@platform/shared/services/logging/logger';

import {
    ORGANIZATION_DEFAULT_LOCALE,
    ORGANIZATION_DEFAULT_TIMEZONE,
    profileUpdateParams,
    rowToOrganizationProfile
} from '../utils/organizationModel.util';
import {emitOrganizationProfileUpdated} from './ports/events.slot';
import {invalidateMcpPolicyCache} from './ports/mcpPolicyCache.slot';
import {readyOrganizationModel} from './ports/organizationModel.slot';

import type {
    OrganizationProfile,
    OrganizationProfilePatch,
    OrganizationScopeModel
} from '@contracts/organization';
import type {ResolvedOrganizationProfile} from '../../public/types/organization.types';
import type {ProfileRow} from '../types/organizationModel.types';

export function buildOrganizationScopeModel(): OrganizationScopeModel {
    const policy = identityAccess.groupPolicy();
    return {
        version: 1,
        locationKinds: LOCATION_KINDS.map((key, i) => ({
            key,
            label: LOCATION_KIND_LABELS[key],
            sortRank: i,
            allowRoot: true
        })),
        groupTypes: GROUP_TYPES.map((key) => ({
            key,
            label: GROUP_TYPE_LABELS[key],
            severityFloorDefault: policy.severityFloorByType[key],
            retentionDaysDefault: policy.retentionDaysByType[key],
            auditRetentionDaysDefault: policy.auditRetentionDaysByType[key]
        })),
        membershipModes: [{key: 'manual', label: 'Manual', enabled: true}],
        groupMemberTypes: [...GROUP_MEMBER_SUBJECT_TYPES],
        tagAssignmentTypes: [...TAG_SUBJECT_TYPES],
        locationAssignmentTypes: [...LOCATION_SUBJECT_TYPES],
        capabilities: {
            customLocationKinds: false,
            dynamicGroups: false,
            nestedGroups: false,
            entityLocationOverride: false
        },
        legacyTransition: {
            canonicalPhysicalScope: 'location',
            canonicalDashboardLocationParam: 'locationId',
            deprecatedDashboardLocationParams: ['siteId'],
            rootGroupImportMode: 'site-only'
        }
    };
}

/** What OrganizationModel offers its takers. */
interface OrganizationModelContract
    extends Pick<
        OrganizationModel,
        | 'readOrganizationProfile'
        | 'readSoleOrganizationId'
        | 'ensureOrganizationProfile'
        | 'getOrganizationProfile'
    > {}

@Injectable()
export class OrganizationModel implements OrganizationModelContract {
    private readonly logger = getLogger('organization-model');

    async readOrganizationProfile(
        orgId: string
    ): Promise<ResolvedOrganizationProfile | null> {
        const result = await callMethod('organization.fn_profile_get_v2', {
            p_id: orgId
        });
        const row = result?.rows?.[0] as ProfileRow | undefined;
        return row ? rowToOrganizationProfile(row) : null;
    }

    // The single tenant of this install, or null when there are none or many.
    async readSoleOrganizationId(): Promise<string | null> {
        const result = await callMethod('organization.fn_profile_sole_id', {});
        const value = extractScalar(result?.rows);
        return typeof value === 'string' && value.length > 0 ? value : null;
    }

    async ensureOrganizationProfile(orgId: string): Promise<void> {
        try {
            await callMethod('organization.fn_profile_ensure', {
                p_id: orgId,
                p_default_dashboard_name: tuning.dashboard.dashboardName,
                p_default_dashboard_type: tuning.dashboard.dashboardType
            });
        } catch (err) {
            this.logger.warn('organization.profile lazy-insert failed', {err});
        }
    }

    async getOrganizationProfile(
        orgId: string
    ): Promise<ResolvedOrganizationProfile> {
        const existing = await this.readOrganizationProfile(orgId);
        if (existing) return existing;
        await this.ensureOrganizationProfile(orgId);
        return {
            id: orgId,
            name: null,
            displayName: null,
            countryCode: null,
            timezoneDefault: ORGANIZATION_DEFAULT_TIMEZONE,
            localeDefault: ORGANIZATION_DEFAULT_LOCALE,
            currencyDefault: null,
            unitSystemDefault: null,
            brandInitials: null,
            brandColor: null,
            metadata: {}
        };
    }
}

export function readOrganizationProfile(
    ...args: Parameters<OrganizationModel['readOrganizationProfile']>
): ReturnType<OrganizationModel['readOrganizationProfile']> {
    return readyOrganizationModel().readOrganizationProfile(...args);
}

export function readSoleOrganizationId(
    ...args: Parameters<OrganizationModel['readSoleOrganizationId']>
): ReturnType<OrganizationModel['readSoleOrganizationId']> {
    return readyOrganizationModel().readSoleOrganizationId(...args);
}

export function ensureOrganizationProfile(
    ...args: Parameters<OrganizationModel['ensureOrganizationProfile']>
): ReturnType<OrganizationModel['ensureOrganizationProfile']> {
    return readyOrganizationModel().ensureOrganizationProfile(...args);
}

export function getOrganizationProfile(
    ...args: Parameters<OrganizationModel['getOrganizationProfile']>
): ReturnType<OrganizationModel['getOrganizationProfile']> {
    return readyOrganizationModel().getOrganizationProfile(...args);
}

/** Writes a validated profile patch for one organization; resolves to the stored profile, or nothing when the row is missing. */
export async function writeOrganizationProfile(
    orgId: string,
    patch: OrganizationProfilePatch
): Promise<OrganizationProfile | undefined> {
    const result = await callMethod(
        'organization.fn_profile_update_v2',
        profileUpdateParams(orgId, patch)
    );
    const row = result?.rows?.[0] as
        | Parameters<typeof rowToOrganizationProfile>[0]
        | undefined;
    if (!row) return undefined;
    // The profile bag holds mcpPolicy; drop the cached copy so changes apply on the next call.
    invalidateMcpPolicyCache(orgId);
    emitOrganizationProfileUpdated(orgId);
    return rowToOrganizationProfile(row);
}
