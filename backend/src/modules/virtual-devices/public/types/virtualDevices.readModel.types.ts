import type {SourceSnapshot as DevicesSourceSnapshot} from '../../../devices/public/types/devices.virtualSource.types';
import type {
    DeviceHealth,
    VirtualDevicePresence,
    VirtualDeviceRoleHealth
} from './virtualDevices.health.types';
import type {
    VirtualDeviceEntity,
    VirtualRoleProjection
} from './virtualDevices.projection.types';

export interface VirtualDeviceRoleStatusEntry {
    available: boolean;
    value: unknown;
    source: {
        deviceExternalId: string;
        componentKey: string;
    };
}

export interface VirtualDeviceMetricRole {
    roleKey: string;
    available: boolean;
    value: unknown;
    unit: string | null;
    projection: VirtualRoleProjection;
}

export interface VirtualDeviceReadModel {
    externalId: string;
    statusRoles: Record<string, VirtualDeviceRoleStatusEntry>;
    metricRoles?: VirtualDeviceMetricRole[];
    entityIds: string[];
    entityDetails: VirtualDeviceEntity[];
    capabilities: Record<string, unknown>;
    methods: string[];
    roleHealth: Record<string, VirtualDeviceRoleHealth>;
    presence: VirtualDevicePresence;
    health: DeviceHealth;
}

/** Presence and last status of one source device. */
export type SourceSnapshot = DevicesSourceSnapshot;
