/** One assignment row (snake_case from fn_tariff_list_assignments). */
export interface TariffAssignmentRow {
    scope_level:
        | 'organization'
        | 'location'
        | 'dashboard'
        | 'device'
        | 'channel';
    dashboard_id: number | null;
    location_id: number | null;
    device_external_id: string | null;
    channel: number | null;
    tariff_id: number;
    commodity: string;
    billed_unit: string;
    direction: 'import' | 'export';
}
