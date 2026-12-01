// Resolves a NormalizedEvent into the membership axes used by alert scope
// matching. Takes the postgres callable as a parameter so unit tests can
// pin the no-silent-catch invariant from commit 0b96ecad without standing
// up the full AlertEngine import chain.

import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../../platform/config/tuning';
import {BoundedMap} from '../../../../../platform/shared/services/boundedMap';
import {SingleFlight} from '../../../../../platform/shared/services/singleFlight';
import {identityAccess} from '../../../../identity-access/public/facade/identityAccess.facade';
import {
    matchesScope,
    scopeHasMembershipSelectors
} from '../../utils/alert/scope';
import {collectEntityIds} from './signals';

import type {ScopeSelector} from '../../../../../types/api/alert';
import type {NormalizedEvent} from '../../utils/alert/types';

export interface SubjectMemberships {
    shellyID?: string;
    entityIds?: readonly string[];
    groupIds?: readonly number[];
    locationIds?: readonly number[];
    tagIds?: readonly number[];
}

export type DbCallMethod = (
    method: string,
    params: Record<string, unknown>
) => Promise<{rows?: Array<Record<string, unknown>>} | undefined>;

interface MembershipRow {
    group_ids?: number[];
    location_ids?: number[];
    tag_ids?: number[];
}

function cacheKey(orgId: string, shellyID: string): string {
    return `${orgId}|${shellyID}|${identityAccess.getOrganizationAccessVersion(orgId)}`;
}

/** What the subject membership resolver offers its takers: the membership axes of an event's subject. */
export interface SubjectMembershipResolverContract {
    resolveSubjectForEvent(
        event: NormalizedEvent,
        pgCall: DbCallMethod,
        scopes?: readonly ScopeSelector[]
    ): Promise<SubjectMemberships>;
}

/** Resolves an event's subject into its membership axes, with a bounded membership cache and a single-flight loader. */
@Injectable()
export class SubjectMembershipResolver
    implements SubjectMembershipResolverContract
{
    // Cache key bakes in the organization access version — local mutations evict; peer-
    // node mutations remain stale up to alertSubjectCacheTtlMs. Scope to
    // alert routing only; never feed permission decisions from this.
    private readonly membershipCache = new BoundedMap<string, MembershipRow>({
        maxSize: tuning.alert.subjectCacheMax,
        ttlMs: tuning.alert.subjectCacheTtlMs
    });
    private membershipLoads = new SingleFlight<string, MembershipRow>(
        'alertMemberships'
    );

    public async resolveSubjectForEvent(
        event: NormalizedEvent,
        pgCall: DbCallMethod,
        scopes?: readonly ScopeSelector[]
    ): Promise<SubjectMemberships> {
        if (!('shellyID' in event)) return {};
        const device = 'device' in event ? event.device : undefined;
        const entityIds = device ? collectEntityIds(device) : undefined;
        const orgId = event.organizationId;
        const shellyID = event.shellyID;
        const localSubject: SubjectMemberships = {shellyID, entityIds};
        const needsMemberships =
            scopes === undefined ||
            scopes.some(
                (scope) =>
                    scopeHasMembershipSelectors(scope) &&
                    !matchesScope(scope, localSubject)
            );
        if (!needsMemberships) return localSubject;

        const row = await this.readSubjectMemberships(orgId, shellyID, pgCall);

        return {
            ...localSubject,
            groupIds: row.group_ids ?? undefined,
            locationIds: row.location_ids ?? undefined,
            tagIds: row.tag_ids ?? undefined
        };
    }

    // Test seam: drops every cached membership.
    public resetSubjectMembershipCacheForTests(): void {
        this.membershipCache.clear();
        this.membershipLoads = new SingleFlight<string, MembershipRow>(
            'alertMemberships'
        );
    }

    /** A device's groups, places (with every place above) and tags; cached. */
    private async readSubjectMemberships(
        orgId: string,
        shellyID: string,
        pgCall: DbCallMethod
    ): Promise<MembershipRow> {
        const key = cacheKey(orgId, shellyID);
        const cached = this.membershipCache.get(key);
        if (cached) return cached;
        const loads = this.membershipLoads;
        return loads.run(key, async () => {
            const res = await pgCall('device.fn_device_memberships', {
                p_org_id: orgId,
                p_shelly_id: shellyID
            });
            const loaded = (res?.rows?.[0] as MembershipRow | undefined) ?? {};
            if (
                loads === this.membershipLoads &&
                key === cacheKey(orgId, shellyID)
            ) {
                this.membershipCache.set(key, loaded);
            }
            return loaded;
        });
    }
}
