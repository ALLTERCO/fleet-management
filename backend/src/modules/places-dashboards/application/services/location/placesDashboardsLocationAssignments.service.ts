import {
    LOCATION_CONFIGURE_DEVICE_ASSIGNMENT_PARAMS,
    LOCATION_SET_ASSIGNMENTS_PARAMS,
    type LocationAssignment,
    type LocationDeviceAssignmentProfile,
    type LocationSubjectType
} from '@contracts/location';
import {
    LocationRemoveAssignmentParamsDto,
    LocationSetAssignmentParamsDto
} from '@contracts/location.params.dto';
import {DevicesReadsFacade} from '@modules/devices/public/facade/devices.reads.facade';
import {Injectable} from '@nestjs/common';
import {callMethod} from '@platform/database/PostgresProvider';
import {analyzeAfterBulkLoad} from '@platform/database/services/databaseDbStatistics.service';
import {requireOrganizationId} from '@platform/rpc/scope';
import {translatePgError} from '@platform/rpc/types/dbErrors';
import RpcError from '@platform/rpc/types/RpcError';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';
import {DomainError} from '@platform/shared/errors/domainError';

import {
    AssignmentRow,
    DeviceAssignmentProfileRow
} from '../../types/placesDashboardsLocation.types';
import {PlacesDashboardsDeviceEventsService} from '../placesDashboardsDeviceEvents.service';
import {PlacesDashboardsLocationAccessService} from './placesDashboardsLocationAccess.service';
import {PlacesDashboardsLocationRowsService} from './placesDashboardsLocationRows.service';
import {PlacesDashboardsLocationSubjectsService} from './placesDashboardsLocationSubjects.service';

import type {Caller} from '@platform/rpc/Caller';

/** What PlacesDashboardsLocationAssignmentsService offers its takers. */
interface PlacesDashboardsLocationAssignmentsServiceContract
    extends Pick<
        PlacesDashboardsLocationAssignmentsService,
        | 'setAssignment'
        | 'setAssignments'
        | 'configureDeviceAssignment'
        | 'removeAssignment'
    > {}

@Injectable()
export class PlacesDashboardsLocationAssignmentsService
    implements PlacesDashboardsLocationAssignmentsServiceContract
{
    public constructor(
        private readonly access: PlacesDashboardsLocationAccessService,
        private readonly subjects: PlacesDashboardsLocationSubjectsService,
        private readonly events: PlacesDashboardsDeviceEventsService,
        private readonly rows: PlacesDashboardsLocationRowsService,
        private readonly devicesHelpers: DevicesReadsFacade
    ) {}

    public async setAssignment(
        p: LocationSetAssignmentParamsDto,
        sender: Caller
    ): Promise<LocationAssignment> {
        const orgId = requireOrganizationId(sender, p);
        await this.subjects.assertLocationSubjectBelongsToOrg(
            orgId,
            p.subjectType,
            p.subjectId
        );
        const allowedSources = await this.access.assertMayMoveSubjects(
            sender,
            orgId,
            [p],
            p.locationId
        );

        try {
            const result = await callMethod(
                'organization.fn_location_set_assignment',
                {
                    p_organization_id: orgId,
                    p_subject_type: p.subjectType,
                    p_subject_id: p.subjectId,
                    p_location_id: p.locationId,
                    p_allowed_source_ids: allowedSources
                }
            );
            const row = result?.rows?.[0] as AssignmentRow | undefined;
            if (!row)
                throw DomainError.operationFailed('location setAssignment');
            this.events.invalidateOrganizationAccess(orgId);
            this.events.emitLocationAssignmentSet(
                p.subjectType,
                p.subjectId,
                p.locationId,
                orgId
            );
            return this.rows.rowToAssignment(row);
        } catch (err: unknown) {
            if (err instanceof RpcError || err instanceof DomainError)
                throw err;
            throw translatePgError(err, 'location setAssignment');
        }
    }

    // One atomic upsert, not an RPC per subject; a subject outside the org rejects the batch
    public async setAssignments(
        params: unknown,
        sender: Caller
    ): Promise<{locationId: number; assigned: LocationAssignment[]}> {
        const p = validateOrThrow<{
            organizationId?: string;
            locationId: number;
            subjects: Array<{
                subjectType: LocationSubjectType;
                subjectId: string;
            }>;
        }>(params, LOCATION_SET_ASSIGNMENTS_PARAMS);
        const orgId = requireOrganizationId(sender, p);

        // Dedup by subject: the PK-conflict upsert cannot touch a row twice in one statement.
        const bySubject = new Map<
            string,
            {subjectType: LocationSubjectType; subjectId: string}
        >();
        for (const s of p.subjects) {
            bySubject.set(`${s.subjectType}:${s.subjectId}`, s);
        }
        const subjects = [...bySubject.values()];

        await this.subjects.assertLocationSubjectsBelongToOrg(orgId, subjects);
        const allowedSources = await this.access.assertMayMoveSubjects(
            sender,
            orgId,
            subjects,
            p.locationId
        );

        try {
            const result = await callMethod(
                'organization.fn_location_set_assignment_batch',
                {
                    p_organization_id: orgId,
                    p_location_id: p.locationId,
                    p_subject_types: subjects.map((s) => s.subjectType),
                    p_subject_ids: subjects.map((s) => s.subjectId),
                    p_allowed_source_ids: allowedSources
                }
            );
            const rows = (result?.rows ?? []) as AssignmentRow[];
            await analyzeAfterBulkLoad(rows.length, 'location assignments set');
            this.events.invalidateOrganizationAccess(orgId);
            this.events.emitLocationAssignmentsSet(p.locationId, orgId);
            return {
                locationId: p.locationId,
                assigned: rows.map((item) => this.rows.rowToAssignment(item))
            };
        } catch (err: unknown) {
            if (err instanceof RpcError || err instanceof DomainError)
                throw err;
            throw translatePgError(err, 'location setAssignments');
        }
    }

    public async configureDeviceAssignment(
        params: unknown,
        sender: Caller
    ): Promise<LocationDeviceAssignmentProfile> {
        const p = validateOrThrow<{
            organizationId?: string;
            locationId: number;
            shellyID: string;
            selectedEntityKeys: string[] | null;
            catalogKind?: string | null;
        }>(params, LOCATION_CONFIGURE_DEVICE_ASSIGNMENT_PARAMS);
        const orgId = requireOrganizationId(sender, p);
        const allowedSources = await this.access.assertMayMoveSubjects(
            sender,
            orgId,
            [{subjectType: 'device', subjectId: p.shellyID}],
            p.locationId
        );
        const updateKind = Object.hasOwn(p, 'catalogKind');
        if (
            updateKind &&
            !(await sender.evaluateComponentPermissionAsync({
                component: 'devices',
                operation: 'update',
                itemId: p.shellyID
            }))
        ) {
            throw RpcError.PermissionDenied(sender.isAuthenticated());
        }
        if (updateKind) {
            await this.devicesHelpers.assertDeviceKindAllowed(
                p.catalogKind ?? null,
                orgId
            );
        }

        try {
            const result = await callMethod(
                'organization.fn_location_configure_device_assignment',
                {
                    p_organization_id: orgId,
                    p_location_id: p.locationId,
                    p_shelly_id: p.shellyID,
                    p_selected_entity_keys: p.selectedEntityKeys,
                    p_update_catalog_kind: updateKind,
                    p_catalog_kind: p.catalogKind ?? null,
                    p_allowed_source_ids: allowedSources
                }
            );
            const row = result?.rows?.[0] as
                | DeviceAssignmentProfileRow
                | undefined;
            if (!row) {
                throw DomainError.operationFailed(
                    'location configureDeviceAssignment'
                );
            }
            this.events.invalidateOrganizationAccess(orgId);
            this.events.emitLocationAssignmentSet(
                'device',
                p.shellyID,
                p.locationId,
                orgId
            );
            return this.rows.rowToDeviceAssignmentProfile(row);
        } catch (err: unknown) {
            if (err instanceof RpcError || err instanceof DomainError)
                throw err;
            throw translatePgError(err, 'location configureDeviceAssignment');
        }
    }

    public async removeAssignment(
        p: LocationRemoveAssignmentParamsDto,
        sender: Caller
    ): Promise<{removed: boolean; assignment: LocationAssignment | null}> {
        const orgId = requireOrganizationId(sender, p);
        const currentLocationId = await this.access.assignedLocationId(
            orgId,
            p.subjectType,
            p.subjectId
        );
        if (currentLocationId === null)
            return {removed: false, assignment: null};
        await this.access.assertMayEditLocation(sender, currentLocationId);

        try {
            const result = await callMethod(
                'organization.fn_location_remove_assignment',
                {
                    p_organization_id: orgId,
                    p_subject_type: p.subjectType,
                    p_subject_id: p.subjectId,
                    // The delete refuses a subject that left the checked location.
                    p_allowed_source_ids: [currentLocationId]
                }
            );
            const row = result?.rows?.[0] as AssignmentRow | undefined;
            if (!row) return {removed: false, assignment: null};
            this.events.invalidateOrganizationAccess(orgId);
            this.events.emitLocationAssignmentRemoved(
                p.subjectType,
                p.subjectId,
                row.location_id,
                orgId
            );
            return {removed: true, assignment: this.rows.rowToAssignment(row)};
        } catch (err: unknown) {
            if (err instanceof RpcError || err instanceof DomainError)
                throw err;
            throw translatePgError(err, 'location removeAssignment');
        }
    }
}
