import {
    type Location,
    type LocationAssignment,
    type LocationDeviceAssignmentProfile,
    type LocationEffective,
    type LocationKindFields
} from '@contracts/location';
import {Injectable} from '@nestjs/common';
import {translatePgError} from '@platform/rpc/types/dbErrors';
import {toIso} from '@platform/rpc/utils/pgRows';
import {DomainError} from '@platform/shared/errors/domainError';

import {
    AssignmentRow,
    DeviceAssignmentProfileRow,
    LocationOp,
    LocationRow
} from '../../types/placesDashboardsLocation.types';
import {locationCoordinateStatus} from '../../utils/location/coordinateStatus';

/** What PlacesDashboardsLocationRowsService offers its takers. */
interface PlacesDashboardsLocationRowsServiceContract
    extends Pick<
        PlacesDashboardsLocationRowsService,
        | 'storedFloorPlanUrl'
        | 'buildKindFields'
        | 'effectiveFromRow'
        | 'emptyEffective'
        | 'rowToLocation'
        | 'rowToAssignment'
        | 'rowToDeviceAssignmentProfile'
        | 'translateDbError'
    > {}

@Injectable()
export class PlacesDashboardsLocationRowsService
    implements PlacesDashboardsLocationRowsServiceContract
{
    private static readonly SUMMARY_COUNT_COLUMNS = [
        ['c_child_locations', 'childLocations'],
        ['c_devices', 'devices'],
        ['c_entities', 'entities'],
        ['c_tags', 'tags'],
        ['c_descendant_devices', 'descendantDevices'],
        ['c_descendant_entities', 'descendantEntities'],
        ['c_groups_referencing', 'groupsReferencingLocation']
    ] as const satisfies readonly (readonly [
        keyof LocationRow,
        keyof NonNullable<Location['counts']>
    ])[];

    public storedFloorPlanUrl(row: LocationRow): string | null {
        const plan = this.buildKindFields(row).floorPlan as
            | {url?: unknown}
            | undefined;
        return typeof plan?.url === 'string' ? plan.url : null;
    }

    public buildKindFields(row: LocationRow): LocationKindFields {
        const out: LocationKindFields = {};
        if (row.timezone) out.timezone = row.timezone;
        if (row.country_code) out.countryCode = row.country_code;
        if (row.region_code) out.regionCode = row.region_code;
        if (row.currency) out.currency = row.currency;
        if (row.regulatory_zone) out.regulatoryZone = row.regulatory_zone;
        if (row.site_type) out.siteType = row.site_type;
        if (row.building_type) out.buildingType = row.building_type;
        if (row.room_type) out.roomType = row.room_type;
        if (row.operational_tier) out.operationalTier = row.operational_tier;
        if (row.access_procedure) out.accessProcedure = row.access_procedure;
        if (row.energy_certification) {
            out.energyCertification = row.energy_certification;
        }
        if (row.floor_number !== null) out.floorNumber = row.floor_number;
        if (row.floor_count !== null) out.floorCount = row.floor_count;
        if (row.gross_floor_area !== null) {
            out.grossFloorArea = Number(row.gross_floor_area);
        }
        if (row.year_built !== null) out.yearBuilt = row.year_built;
        if (row.capacity !== null) out.capacity = row.capacity;
        if (row.room_number) out.roomNumber = row.room_number;
        if (row.address) out.address = row.address;
        if (row.geo) out.geo = row.geo;
        if (row.operating_hours) out.operatingHours = row.operating_hours;
        if (row.primary_contact) out.primaryContact = row.primary_contact;
        if (row.emergency_contact) out.emergencyContact = row.emergency_contact;
        if (row.environmental_setpoint) {
            out.environmentalSetpoint = row.environmental_setpoint;
        }
        if (
            Array.isArray(row.compliance_tags) &&
            row.compliance_tags.length > 0
        ) {
            out.complianceTags = row.compliance_tags;
        }
        const viz =
            row.metadata && typeof row.metadata === 'object'
                ? (row.metadata as Record<string, unknown>).viz
                : null;
        if (viz && typeof viz === 'object') {
            const v = viz as Record<string, unknown>;
            if (v.floorPlan) out.floorPlan = v.floorPlan;
            if (v.devicePlacements) out.devicePlacements = v.devicePlacements;
            if (v.zones) out.zones = v.zones;
        }
        const details =
            row.metadata && typeof row.metadata === 'object'
                ? (row.metadata as Record<string, unknown>).locationDetails
                : null;
        if (details && typeof details === 'object') {
            const d = details as Record<string, unknown>;
            if (
                Array.isArray(d.tags) &&
                d.tags.every((t) => typeof t === 'string')
            ) {
                out.tags = d.tags;
            }
            if (typeof d.notes === 'string') out.notes = d.notes;
        }
        return out;
    }

    public effectiveFromRow(row: LocationRow): LocationEffective {
        return {
            timezone: row.timezone,
            countryCode: row.country_code,
            currency: row.currency,
            regulatoryZone: row.regulatory_zone,
            complianceTags: row.compliance_tags ?? []
        };
    }

    public emptyEffective(): LocationEffective {
        return {
            timezone: null,
            countryCode: null,
            currency: null,
            regulatoryZone: null,
            complianceTags: []
        };
    }

    public rowToLocation(row: LocationRow): Location {
        const kindFields = this.buildKindFields(row);
        const loc: Location = {
            id: row.id,
            organizationId: row.organization_id,
            name: row.name,
            kind: row.kind,
            parentLocationId: row.parent_location_id,
            sortOrder: row.sort_order,
            kindFields,
            customFields: row.custom_fields ?? {},
            effective: this.effectiveFromRow(row),
            coordinateStatus: locationCoordinateStatus(kindFields),
            createdAt: toIso(row.created_at) ?? '',
            updatedAt: toIso(row.updated_at)
        };
        // A NULL column is a count the SQL did not compute: omit it, never report 0.
        const counts: NonNullable<Location['counts']> = {};
        for (const [
            column,
            field
        ] of PlacesDashboardsLocationRowsService.SUMMARY_COUNT_COLUMNS) {
            const value = row[column];
            if (value != null) counts[field] = Number(value);
        }
        if (Object.keys(counts).length > 0) loc.counts = counts;
        return loc;
    }

    public rowToAssignment(row: AssignmentRow): LocationAssignment {
        return {
            organizationId: row.organization_id,
            subjectType: row.subject_type,
            subjectId: row.subject_id,
            locationId: row.location_id,
            createdAt: toIso(row.created_at) ?? '',
            updatedAt: toIso(row.updated_at)
        };
    }

    public rowToDeviceAssignmentProfile(
        row: DeviceAssignmentProfileRow
    ): LocationDeviceAssignmentProfile {
        return {
            organizationId: row.organization_id,
            locationId: row.location_id,
            shellyID: row.shelly_id,
            selectedEntityKeys: row.selected_entity_keys,
            catalogKind: row.catalog_kind,
            createdAt: toIso(row.created_at) ?? '',
            updatedAt: toIso(row.updated_at)
        };
    }

    public translateDbError(
        err: unknown,
        operation: LocationOp
    ): ReturnType<typeof translatePgError> | DomainError {
        if (err instanceof DomainError) return err;
        return translatePgError(err, `location ${operation}`, {
            unique: (constraint) =>
                constraint === 'locations_code_unique'
                    ? 'LocationCodeConflict'
                    : 'LocationNameConflict',
            foreignKey:
                operation === 'delete'
                    ? (constraint) =>
                          constraint.startsWith('location_assignments')
                              ? 'LocationDeleteBlockedHasAssignments'
                              : 'LocationDeleteBlockedHasChildren'
                    : undefined
        });
    }
}
