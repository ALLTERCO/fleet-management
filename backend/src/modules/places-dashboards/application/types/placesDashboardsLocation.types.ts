import {
    type LocationCustomFields,
    type LocationKind,
    type LocationSubjectType
} from '@contracts/location';

export interface LocationRow {
    id: number;
    organization_id: string;
    name: string;
    kind: LocationKind;
    parent_location_id: number | null;
    sort_order: number;
    timezone: string | null;
    address: Record<string, unknown> | null;
    geo: Record<string, unknown> | null;
    country_code: string | null;
    region_code: string | null;
    currency: string | null;
    regulatory_zone: string | null;
    site_type: string | null;
    building_type: string | null;
    room_type: string | null;
    operational_tier: string | null;
    access_procedure: string | null;
    energy_certification: string | null;
    floor_number: number | null;
    floor_count: number | null;
    gross_floor_area: number | string | null;
    year_built: number | null;
    capacity: number | null;
    room_number: string | null;
    compliance_tags: string[] | null;
    operating_hours: Record<string, unknown> | null;
    primary_contact: Record<string, unknown> | null;
    emergency_contact: Record<string, unknown> | null;
    environmental_setpoint: Record<string, unknown> | null;
    custom_fields: LocationCustomFields | null;
    /** Free-form JSONB sidecar (.viz, .locationDetails), surfaced under kindFields */
    metadata: Record<string, unknown> | null;
    created_at: Date | string;
    updated_at: Date | string | null;
    c_child_locations?: number | string | null;
    c_devices?: number | string | null;
    c_entities?: number | string | null;
    c_tags?: number | string | null;
    c_descendant_devices?: number | string | null;
    c_descendant_entities?: number | string | null;
    c_groups_referencing?: number | string | null;
}

export interface AssignmentRow {
    organization_id: string;
    subject_type: LocationSubjectType;
    subject_id: string;
    location_id: number;
    created_at: Date | string;
    updated_at: Date | string | null;
}

export interface DeviceAssignmentProfileRow {
    organization_id: string;
    location_id: number;
    shelly_id: string;
    selected_entity_keys: string[] | null;
    catalog_kind: string | null;
    created_at: Date | string;
    updated_at: Date | string | null;
}

export type LocationOp = 'create' | 'update' | 'delete';
