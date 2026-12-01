import type {
    ProjectionTransform as DevicesProjectionTransform,
    VirtualRoleProjection as DevicesVirtualRoleProjection
} from '../../../devices/public/types/devices.replacementVirtual.types';
import type {DevicesVirtualEntity} from '../../../devices/public/types/devices.virtualEntity.types';
import type {VirtualRoleHistorySeries as DevicesVirtualRoleHistorySeries} from '../../../devices/public/types/devices.virtualSource.types';

/** The binding fields a virtual entity is projected from. */
export interface VirtualEntityProjectionBinding {
    roleKey: string;
    sourceExternalId: string;
    sourceComponentKey: string;
    writable: boolean | null;
    sourceSnapshot: Record<string, unknown> | null;
    roleMetadata: Record<string, unknown> | null;
    unit?: string | null;
}

/** One virtual role that needs a stable component id. */
export interface VirtualComponentIdentityInput {
    roleKey: string;
    sourceComponentKey: string;
    entityType: string;
}

/** Canonical retained store a virtual role reads its history from. */
export type VirtualRoleHistorySeries = DevicesVirtualRoleHistorySeries;

/** How a projected raw value is turned into the role's value (devices owns it). */
export type ProjectionTransform = DevicesProjectionTransform;

/** The logical reading definition one role binding resolves to (devices owns it). */
export type VirtualRoleProjection = DevicesVirtualRoleProjection;

/** One entity a virtual device shows, projected from a role (devices owns it). */
export type ProjectedVirtualEntity = DevicesVirtualEntity;

export type VirtualDeviceEntity = ProjectedVirtualEntity;

export interface VirtualEntityResolution {
    deviceListId: number;
    deviceExternalId: string;
    roleKey: string;
    entity: ProjectedVirtualEntity;
    online: boolean;
    status: unknown;
    sourceDeviceExternalId: string;
    sourceComponentKey: string;
    writable: boolean;
}

export interface VirtualEntityOwnerSummary {
    deviceExternalId: string;
    entityCount: number;
}
