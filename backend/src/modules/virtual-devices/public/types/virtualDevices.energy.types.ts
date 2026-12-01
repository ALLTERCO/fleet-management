/** One tenant, or every tenant for a caller allowed to cross organizations. */
export type VirtualSourceOrganization =
    | string
    | {readonly crossOrganization: true};

export interface VirtualEnergySource {
    organizationId?: string;
    virtualDeviceListId: number;
    roleKey: string;
    sourceDeviceListId: number;
    sourceExternalId: string;
    /** Every retained generation for authorization; descriptor remains one/role. */
    historySourceExternalIds?: string[];
    historySources?: Array<{
        externalId: string;
        deviceListId: number;
        channel: number;
        effectiveFrom: string;
        effectiveTo: string | null;
        mode: string;
    }>;
    sourceComponentKey: string;
    /** linked, materialized, derived or live_only: whether history reads the source or the projected samples. */
    mode: string;
    channel: number;
    tag: string;
    series: 'energy';
    roleMetadata: Record<string, unknown> | null;
    sourceSnapshot: Record<string, unknown> | null;
    transformJson: Record<string, unknown> | null;
    unit: string | null;
    valueType: string | null;
    sensorSource?: string;
    commodity?: string;
    electricalSource?: string;
}

export interface VirtualRoleSource
    extends Omit<VirtualEnergySource, 'tag' | 'series'> {
    series: 'status' | 'sensor_numeric' | 'sensor_event' | 'energy';
    field: string;
}
