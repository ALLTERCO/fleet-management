import {type LocationKind, type LocationSubjectType} from '@contracts/location';
import {IdentityAccessFacade} from '@modules/identity-access/public/facade/identityAccess.facade';
import {Injectable} from '@nestjs/common';
import {callMethod} from '@platform/database/PostgresProvider';
import RpcError from '@platform/rpc/types/RpcError';
import {DomainError} from '@platform/shared/errors/domainError';

import {LocationRow} from '../../types/placesDashboardsLocation.types';

import type {Caller} from '@platform/rpc/Caller';

/** What PlacesDashboardsLocationAccessService offers its takers. */
interface PlacesDashboardsLocationAccessServiceContract
    extends Pick<
        PlacesDashboardsLocationAccessService,
        | 'assertMayAttachTo'
        | 'assertMayEditLocation'
        | 'assertMayMoveSubjects'
        | 'assignedLocationId'
        | 'currentRow'
        | 'parentKind'
        | 'parentCountryCode'
    > {}

@Injectable()
export class PlacesDashboardsLocationAccessService
    implements PlacesDashboardsLocationAccessServiceContract
{
    public constructor(private readonly identityAccess: IdentityAccessFacade) {}

    // A tree-bound grant must not outgrow its tree: attaching needs the right on the parent
    public async assertMayAttachTo(
        sender: Caller,
        operation: 'create' | 'update',
        parentId: number | null
    ): Promise<void> {
        const allowed =
            parentId === null
                ? await this.identityAccess.hasTenantWideComponentPermission(
                      sender,
                      'locations',
                      operation
                  )
                : await sender.evaluateComponentPermissionAsync({
                      component: 'locations',
                      operation,
                      itemId: parentId
                  });
        if (!allowed) throw RpcError.PermissionDenied(sender.isAuthenticated());
    }

    public async assertMayEditLocation(
        sender: Caller,
        locationId: number
    ): Promise<void> {
        const allowed = await sender.evaluateComponentPermissionAsync({
            component: 'locations',
            operation: 'update',
            itemId: locationId
        });
        if (!allowed) throw RpcError.PermissionDenied(sender.isAuthenticated());
    }

    // Assigning moves subjects out of their locations, so each source needs edit; null = all
    public async assertMayMoveSubjects(
        sender: Caller,
        orgId: string,
        subjects: Array<{subjectType: LocationSubjectType; subjectId: string}>,
        targetLocationId: number
    ): Promise<number[] | null> {
        if (sender.grantsTenantWide('locations', 'update')) return null;
        const sources = await this.sourceLocationIds(orgId, subjects);
        sources.delete(targetLocationId);
        for (const locationId of sources) {
            await this.assertMayEditLocation(sender, locationId);
        }
        return [...sources].sort((a, b) => a - b);
    }

    // Unfiltered on purpose: the caller authorizes against the answer.
    private async sourceLocationIds(
        orgId: string,
        subjects: Array<{subjectType: LocationSubjectType; subjectId: string}>
    ): Promise<Set<number>> {
        const result = await callMethod(
            'organization.fn_location_assignments_for_subjects',
            {
                p_organization_id: orgId,
                p_subject_types: subjects.map((s) => s.subjectType),
                p_subject_ids: subjects.map((s) => s.subjectId)
            }
        );
        const rows = (result?.rows ?? []) as Array<{location_id: number}>;
        return new Set(rows.map((r) => r.location_id));
    }

    // Unfiltered on purpose: the caller authorizes against the answer; null when unassigned
    public async assignedLocationId(
        orgId: string,
        subjectType: LocationSubjectType,
        subjectId: string
    ): Promise<number | null> {
        const result = await callMethod(
            'organization.fn_location_list_assignments',
            {
                p_organization_id: orgId,
                p_subject_type: subjectType,
                p_subject_id: subjectId,
                p_location_id: null,
                p_location_ids: null,
                p_limit: 1,
                p_offset: 0,
                p_allowed_ids: null
            }
        );
        const row = result?.rows?.[0] as
            | {location_id: number | null}
            | undefined;
        return row?.location_id ?? null;
    }

    public async currentRow(orgId: string, id: number): Promise<LocationRow> {
        const res = await callMethod('organization.fn_location_get', {
            p_organization_id: orgId,
            p_id: id,
            p_include_summary: false,
            p_allowed_location_ids: null,
            p_allowed_device_ids: null,
            p_allowed_group_ids: null,
            p_allowed_tag_ids: null
        });
        const row = res?.rows?.[0] as LocationRow | undefined;
        if (!row) throw new DomainError('LocationNotFound', {details: {id}});
        return row;
    }

    public async parentKind(
        orgId: string,
        parentId: number | null
    ): Promise<LocationKind | null> {
        if (parentId == null) return null;
        return (await this.currentRow(orgId, parentId)).kind;
    }

    public async parentCountryCode(
        orgId: string,
        parentId: number | null
    ): Promise<string | undefined> {
        if (parentId == null) return undefined;
        const row = await this.currentRow(orgId, parentId);
        return row.country_code ?? undefined;
    }
}
