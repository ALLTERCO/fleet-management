import {
    LOCATION_LIST_ASSIGNMENTS_PARAMS,
    LOCATION_LIST_DEVICE_ASSIGNMENT_PROFILES_PARAMS,
    type LocationSubjectType
} from '@contracts/location';
import {IdentityAccessFacade} from '@modules/identity-access/public/facade/identityAccess.facade';
import {Injectable} from '@nestjs/common';
import {callMethod} from '@platform/database/PostgresProvider';
import {jsonbParam} from '@platform/database/utils/databasePostgresJsonb.util';
import {requireOrganizationId} from '@platform/rpc/scope';
import {
    isMembershipKey,
    keysetListPage,
    keysetPageRequest
} from '@platform/rpc/utils/keysetPage';
import {buildListResponse} from '@platform/rpc/utils/listResponse';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';

import {
    AssignmentRow,
    DeviceAssignmentProfileRow
} from '../../types/placesDashboardsLocation.types';
import {PlacesDashboardsLocationRowsService} from './placesDashboardsLocationRows.service';

import type {Caller} from '@platform/rpc/Caller';

type AssignmentListRow = Partial<AssignmentRow> & {
    total_count?: number | string | null;
    cursor_key?: unknown;
};

type DeviceAssignmentProfileListRow = DeviceAssignmentProfileRow & {
    total_count?: number | string;
};

/** What PlacesDashboardsLocationAssignmentReadsService offers its takers. */
interface PlacesDashboardsLocationAssignmentReadsServiceContract
    extends Pick<
        PlacesDashboardsLocationAssignmentReadsService,
        'listAssignments' | 'listDeviceAssignmentProfiles'
    > {}

@Injectable()
export class PlacesDashboardsLocationAssignmentReadsService
    implements PlacesDashboardsLocationAssignmentReadsServiceContract
{
    public constructor(
        private readonly identityAccess: IdentityAccessFacade,
        private readonly rows: PlacesDashboardsLocationRowsService
    ) {}

    public async listAssignments(params: unknown, sender: Caller) {
        const p = validateOrThrow<{
            organizationId?: string;
            subjectType?: LocationSubjectType;
            subjectId?: string;
            locationId?: number;
            locationIds?: number[];
            limit?: number;
            offset?: number;
            cursor?: string;
        }>(params, LOCATION_LIST_ASSIGNMENTS_PARAMS);
        const orgId = requireOrganizationId(sender, p);
        const page = keysetPageRequest(p, {
            defaultLimit: 200,
            isKey: isMembershipKey
        });

        const scope =
            await this.identityAccess.readableResourceAllowlistsAsync(sender);
        const result = await callMethod(
            'organization.fn_location_assignments_page',
            {
                p_organization_id: orgId,
                p_subject_type: p.subjectType ?? null,
                p_subject_id: p.subjectId ?? null,
                p_location_id: p.locationId ?? null,
                p_location_ids:
                    Array.isArray(p.locationIds) && p.locationIds.length > 0
                        ? p.locationIds
                        : null,
                p_limit: page.fetchLimit,
                p_offset: page.offset,
                p_allowed_ids: scope.locations,
                p_after: page.after ? jsonbParam(page.after) : null,
                p_skip_total: page.after !== null
            }
        );
        return keysetListPage((result?.rows ?? []) as AssignmentListRow[], {
            page,
            isRow: (r) => r.cursor_key != null,
            toItem: (r) =>
                r.subject_id == null
                    ? null
                    : this.rows.rowToAssignment(r as AssignmentRow)
        });
    }

    public async listDeviceAssignmentProfiles(params: unknown, sender: Caller) {
        const p = validateOrThrow<{
            organizationId?: string;
            locationIds?: number[];
            shellyIDs?: string[];
            limit?: number;
            offset?: number;
        }>(params, LOCATION_LIST_DEVICE_ASSIGNMENT_PROFILES_PARAMS);
        const orgId = requireOrganizationId(sender, p);
        const limit = p.limit ?? 200;
        const offset = p.offset ?? 0;
        const scope =
            await this.identityAccess.readableResourceAllowlistsAsync(sender);
        const result = await callMethod(
            'organization.fn_location_list_device_assignment_profiles',
            {
                p_organization_id: orgId,
                p_location_ids: p.locationIds?.length ? p.locationIds : null,
                p_shelly_ids: p.shellyIDs?.length ? p.shellyIDs : null,
                p_limit: limit,
                p_offset: offset,
                p_allowed_ids: scope.locations
            }
        );
        const rows = (result?.rows ?? []) as DeviceAssignmentProfileListRow[];
        const total = rows.length > 0 ? Number(rows[0].total_count ?? 0) : 0;
        return buildListResponse(
            rows.map((item) => this.rows.rowToDeviceAssignmentProfile(item)),
            total,
            limit,
            offset
        );
    }
}
