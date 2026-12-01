import {
    LOCATION_CREATE_PARAMS,
    LOCATION_UPDATE_PARAMS,
    type Location,
    type LocationCustomFields,
    type LocationKind,
    type LocationKindFields
} from '@contracts/location';
import {LocationUploadTicketParamsSchemaDto} from '@contracts/upload.params.dto';
import {Injectable} from '@nestjs/common';
import {callMethod} from '@platform/database/PostgresProvider';
import {requireOrganizationId} from '@platform/rpc/scope';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';
import {DomainError} from '@platform/shared/errors/domainError';

import {LocationRow} from '../../types/placesDashboardsLocation.types';
import {PlacesDashboardsDeviceEventsService} from '../placesDashboardsDeviceEvents.service';
import {
    issueUploadTicket,
    uploadTicketResponse,
    uploadTicketUserFromSender
} from '../uploadTickets';
import {PlacesDashboardsLocationAccessService} from './placesDashboardsLocationAccess.service';
import {PlacesDashboardsLocationGeographyService} from './placesDashboardsLocationGeography.service';
import {PlacesDashboardsLocationRowsService} from './placesDashboardsLocationRows.service';
import {validateKindFields} from './validator';

import type {Caller} from '@platform/rpc/Caller';

/** What PlacesDashboardsLocationWritesService offers its takers. */
interface PlacesDashboardsLocationWritesServiceContract
    extends Pick<
        PlacesDashboardsLocationWritesService,
        'create' | 'update' | 'floorPlanCreateUploadTicket'
    > {}

@Injectable()
export class PlacesDashboardsLocationWritesService
    implements PlacesDashboardsLocationWritesServiceContract
{
    public constructor(
        private readonly access: PlacesDashboardsLocationAccessService,
        private readonly geography: PlacesDashboardsLocationGeographyService,
        private readonly events: PlacesDashboardsDeviceEventsService,
        private readonly rows: PlacesDashboardsLocationRowsService
    ) {}

    public async create(params: unknown, sender: Caller): Promise<Location> {
        const p = validateOrThrow<{
            organizationId?: string;
            name: string;
            kind: LocationKind;
            parentLocationId?: number | null;
            sortOrder?: number;
            kindFields?: LocationKindFields;
            customFields?: LocationCustomFields;
        }>(params, LOCATION_CREATE_PARAMS);
        const orgId = requireOrganizationId(sender, p);
        await this.access.assertMayAttachTo(
            sender,
            'create',
            p.parentLocationId ?? null
        );
        const parentKind = await this.access.parentKind(
            orgId,
            p.parentLocationId ?? null
        );
        const parentCountryCode = await this.access.parentCountryCode(
            orgId,
            p.parentLocationId ?? null
        );
        const kindFields = validateKindFields(
            p.kind,
            p.kindFields,
            parentKind,
            parentCountryCode
        );
        const customFields = p.customFields ?? {};

        try {
            const result = await callMethod('organization.fn_location_create', {
                p_organization_id: orgId,
                p_name: p.name.trim(),
                p_kind: p.kind,
                p_parent_location_id: p.parentLocationId ?? null,
                p_sort_order: p.sortOrder ?? 0,
                p_kind_fields: kindFields,
                p_custom_fields: customFields
            });
            const row = result?.rows?.[0] as LocationRow | undefined;
            if (!row) throw DomainError.operationFailed('location create');
            this.events.invalidateOrganizationAccess(orgId);
            this.events.emitLocationCreated(row.id, row.name, orgId);
            return this.rows.rowToLocation(
                await this.geography.ensureGeographyTree(sender, row)
            );
        } catch (err: unknown) {
            throw this.rows.translateDbError(err, 'create');
        }
    }

    public async update(params: unknown, sender: Caller): Promise<Location> {
        const p = validateOrThrow<{
            organizationId?: string;
            id: number;
            name?: string;
            parentLocationId?: number | null;
            sortOrder?: number;
            kindFields?: LocationKindFields;
            customFields?: LocationCustomFields;
        }>(params, LOCATION_UPDATE_PARAMS);
        const orgId = requireOrganizationId(sender, p);

        const current = await this.access.currentRow(orgId, p.id);
        const nextParentId =
            p.parentLocationId === undefined
                ? current.parent_location_id
                : p.parentLocationId;
        if (nextParentId !== current.parent_location_id) {
            await this.access.assertMayAttachTo(sender, 'update', nextParentId);
        }
        const parentKind = await this.access.parentKind(orgId, nextParentId);
        const parentCountryCode = await this.access.parentCountryCode(
            orgId,
            nextParentId
        );

        // Shallow top-level merge keeps sibling keys in partial patches; sending null clears a key
        const kindFields =
            p.kindFields !== undefined
                ? validateKindFields(
                      current.kind,
                      {...this.rows.buildKindFields(current), ...p.kindFields},
                      parentKind,
                      parentCountryCode,
                      this.rows.storedFloorPlanUrl(current)
                  )
                : undefined;
        const customFields =
            p.customFields !== undefined
                ? {...(current.custom_fields ?? {}), ...p.customFields}
                : undefined;

        const clearParent = p.parentLocationId === null;

        try {
            const result = await callMethod('organization.fn_location_update', {
                p_organization_id: orgId,
                p_id: p.id,
                p_name: p.name?.trim() ?? null,
                p_parent_location_id: clearParent
                    ? null
                    : (p.parentLocationId ?? null),
                p_clear_parent: clearParent,
                p_sort_order: p.sortOrder ?? null,
                p_kind_fields: kindFields ?? null,
                p_custom_fields: customFields ?? null
            });
            const row = result?.rows?.[0] as LocationRow | undefined;
            if (!row)
                throw new DomainError('LocationNotFound', {
                    details: {id: p.id}
                });
            this.events.invalidateOrganizationAccess(orgId);
            this.events.emitLocationUpdated(row.id, row.name, orgId);
            // Only an address edit can newly place a location on the map.
            if (!Object.hasOwn(p.kindFields ?? {}, 'address')) {
                return this.rows.rowToLocation(row);
            }
            return this.rows.rowToLocation(
                await this.geography.ensureGeographyTree(sender, row)
            );
        } catch (err: unknown) {
            throw this.rows.translateDbError(err, 'update');
        }
    }

    public async floorPlanCreateUploadTicket(
        p: LocationUploadTicketParamsSchemaDto,
        sender: Caller
    ) {
        requireOrganizationId(sender, {});
        return uploadTicketResponse(
            await issueUploadTicket({
                kind: 'floor_plan',
                user: uploadTicketUserFromSender(sender),
                payload: {locationId: p.locationId}
            })
        );
    }
}
