import type {
    VirtualDeviceHistoryReadRoleDto,
    VirtualDeviceHistoryReadRoleParams
} from '../../../../types/api/virtualdevice';

// Shapes devices' virtual role history port speaks, restated structurally from
// virtual-devices so devices never imports that module.

/** One tenant, or every tenant for a caller allowed to cross organizations. */
export type DevicesVirtualSourceOrganization =
    | string
    | {readonly crossOrganization: true};

/** One virtual device role bound to a source device and component. */
export interface DevicesVirtualRoleSource {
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
    mode: string;
    channel: number;
    series: 'status' | 'sensor_numeric' | 'sensor_event' | 'energy';
    field: string;
    roleMetadata: Record<string, unknown> | null;
    sourceSnapshot: Record<string, unknown> | null;
    transformJson: Record<string, unknown> | null;
    unit: string | null;
    valueType: string | null;
    sensorSource?: string;
    commodity?: string;
    electricalSource?: string;
}

/** Input of one role history read. */
export type DevicesVirtualRoleHistoryInput =
    VirtualDeviceHistoryReadRoleParams & {timezone?: string};

/** Result of one role history read. */
export type DevicesVirtualRoleHistoryResult = VirtualDeviceHistoryReadRoleDto;

/** A row that names the source devices it reads. */
export interface DevicesVirtualSourceAttributed {
    sourceExternalId: string;
    historySourceExternalIds?: readonly string[];
    historySources?: ReadonlyArray<{
        externalId: string;
        effectiveFrom: string;
        effectiveTo: string | null;
    }>;
}

/** The caller whose device access filters the sources. */
export interface DevicesVirtualSourceSender {
    filterAccessibleDevices(ids: string[]): Promise<Set<string>>;
}
