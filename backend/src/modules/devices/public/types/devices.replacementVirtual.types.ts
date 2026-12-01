// Plain data devices' replacement port speaks with virtual-devices: a role
// binding's projection and a source component's classification. Devices owns
// them; virtual-devices' role projection and source classifier export the
// same names, so devices never imports that module.
import type {
    VirtualDeviceHistoryMode,
    VirtualDeviceRoleValueType
} from '../../../../types/api/virtualdevice';
import type {VirtualRoleHistorySeries} from './devices.virtualSource.types';

/** One role binding a projection is resolved from. */
export interface RoleProjectionBinding {
    roleKey: string;
    sourceComponentKey: string;
    mode?: VirtualDeviceHistoryMode;
    unit?: string | null;
    valueType?: string | null;
    sourceSnapshot?: Record<string, unknown> | null;
    roleMetadata?: Record<string, unknown> | null;
    transformJson?: Record<string, unknown> | null;
}

/** How a projected raw value is turned into the role's value. */
export type ProjectionTransform =
    | {kind: 'none'}
    | {kind: 'scale'; factor: number}
    | {kind: 'offset'; offset: number}
    | {kind: 'invert'}
    | {kind: 'enum_map'; mapping: Readonly<Record<string, string>>};

/** The logical reading definition one role binding resolves to. */
export interface VirtualRoleProjection {
    /** Leaf inside the source component used for the live value. */
    valuePath: string;
    /** Canonical retained store and field used for historical reads. */
    series: VirtualRoleHistorySeries;
    field: string;
    sensorSource?: string;
    commodity?: string;
    electricalSource?: string;
    transform: ProjectionTransform;
}

/** Where a source component comes from. */
export type SourceFamily =
    | 'Virtual'
    | 'BTHome'
    | 'LNM'
    | 'Physical'
    | 'Connector'
    | null;

/** What a source component is and how a role can bind to it. */
export interface SourceComponentClassification {
    componentKey: string;
    componentType: string;
    rawComponentType: string;
    sourceFamily: SourceFamily;
    roleValueType: VirtualDeviceRoleValueType;
    writable: boolean;
    label: string | null;
    unit?: string;
    objectId?: number | null;
    sourceHints: Record<string, unknown>;
}

/** One component of a device snapshot to classify. */
export interface ClassifySourceComponentInput {
    deviceExternalId: string;
    deviceKind?: string | null;
    jdoc: Record<string, unknown>;
    componentKey: string;
}

/** A device snapshot whose bindable component keys are listed. */
export interface CollectBindableComponentKeysInput {
    jdoc: Record<string, unknown>;
    includeGroups?: boolean;
    includeConnectors?: boolean;
}
