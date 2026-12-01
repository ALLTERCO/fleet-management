// Shapes devices' energy sensor reads port speaks, restated structurally from
// energy so devices never imports that module.
import type {DashboardScope} from '../../../../types/api/fleet';

/** The sender's capability to read across organizations. */
export interface DevicesSensorSenderCapabilities {
    canCrossOrganizations?(): boolean;
}

/** The sender members energy's scope resolution reads. */
export interface DevicesScopeSender extends DevicesSensorSenderCapabilities {
    getAllowedIdsForComponent(component: string): Array<string | number> | null;
    filterAccessibleDevices(ids: string[]): Promise<Set<string>>;
    getOrganizationId(): string | undefined;
}

/** The scope or device list a sensor read names; at most one is set. */
export interface DevicesScopeSelector {
    scope?: DashboardScope;
    devices?: string[];
}

/** Resolved devices: internal ids and the internal id to shellyID map. */
export interface DevicesResolvedScope {
    readonly internalIds: readonly number[];
    readonly idMap: Readonly<Record<number, string>>;
}

/** A scope kind and id to resolve to shellyIDs within an organization. */
export interface DevicesScopeShellyIDsQuery {
    orgId: string;
    scopeKind: 'group' | 'location' | 'tag' | 'fleet';
    scopeId: number | null;
}

/** The device lookups energy's scope resolution calls. */
export interface DevicesScopeSource {
    resolveScopeShellyIDs(opts: DevicesScopeShellyIDsQuery): Promise<string[]>;
    resolveGroupDevices(
        groupId: number,
        organizationId: string
    ): Promise<DevicesResolvedScope>;
    resolveDevices(shellyIDs: readonly string[]): Promise<DevicesResolvedScope>;
    resolveFleetDevices(): DevicesResolvedScope | Promise<DevicesResolvedScope>;
}

/** One discrete sensor event row (device_sensor.fn_events_query). */
export interface DevicesSensorEventsRow {
    ts: string;
    device_id: number;
    source: string;
    kind: string;
    channel: number | null;
    state: number;
    observation?: 'live' | 'reconnect';
}

/** One numeric rollup row (device_sensor.fn_numeric_history). */
export interface DevicesSensorNumericRow {
    bucket: string;
    device_id: number;
    source: string;
    channel: number | null;
    sample_count: number | string;
    // NUMERIC columns arrive as string from the pg driver; the handler coerces.
    avg_value: number | string | null;
    min_value: number | string | null;
    max_value: number | string | null;
}

/** The filter of a discrete sensor events read. */
export interface DevicesSensorEventsQuery {
    organizationId: string | null;
    internalIds: readonly number[];
    kind: string | null;
    from: Date;
    to: Date;
    limit?: number;
    offset?: number;
}

/** The filter of a numeric sensor rollup read. */
export interface DevicesSensorNumericQuery {
    organizationId: string | null;
    internalIds: readonly number[];
    kind: string;
    source: string | null;
    from: Date;
    to: Date;
    bucket: string;
    limit?: number;
    offset?: number;
}

/** The two sensor reads the Sensor.Query and Sensor.Events handlers call. */
export interface DevicesSensorRowReader {
    queryEvents(
        opts: DevicesSensorEventsQuery
    ): Promise<DevicesSensorEventsRow[]>;
    queryNumeric(
        opts: DevicesSensorNumericQuery
    ): Promise<DevicesSensorNumericRow[]>;
}
