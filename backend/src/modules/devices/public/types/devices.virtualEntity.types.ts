import type {SourceSnapshot} from './devices.virtualSource.types';

// Plain data devices' entity list and entity commands read about virtual
// entities. Devices owns the shapes; virtual-devices' rows fit them
// structurally and only the fields devices reads are stated.

/** One virtual entity as the entity component reads it. */
export interface DevicesVirtualEntity {
    id: string;
    name: string;
    type: string;
    source: string;
    properties: {
        id: number;
        roleKey: string;
        sourceDeviceExternalId: string;
        sourceComponentKey: string;
        available: boolean;
        writable: boolean;
        unit?: string;
        min?: number;
        max?: number;
        step?: number;
        options?: Record<string, string>;
        objName?: string;
        sensorType?: string;
        type?: string;
    };
}

/** A virtual entity with the device that owns it and its live state. */
export interface DevicesVirtualEntityResolution {
    deviceExternalId: string;
    roleKey: string;
    entity: DevicesVirtualEntity;
    online: boolean;
    status: unknown;
    sourceDeviceExternalId: string;
}

/** A virtual device that owns entities, with how many. */
export interface DevicesVirtualEntityOwnerSummary {
    deviceExternalId: string;
    entityCount: number;
}

/** Which virtual entity to resolve. */
export interface DevicesVirtualEntityResolveInput {
    organizationId: string;
    entityId: string;
}

/** Which virtual entities of an organization to list. */
export interface DevicesVirtualEntityListInput {
    organizationId: string;
    deviceExternalIds?: readonly string[];
}

/** The database and live status access devices hands to the entity reads. */
export interface DevicesVirtualEntityReadDeps {
    queryRows<T = unknown>(
        sql: string,
        params?: readonly unknown[]
    ): Promise<Array<T>>;
    getSourceSnapshot(
        externalId: string
    ): SourceSnapshot | null | Promise<SourceSnapshot | null>;
}

/** The database access devices hands to the owner list. */
export type DevicesVirtualEntityOwnerDeps = Pick<
    DevicesVirtualEntityReadDeps,
    'queryRows'
>;

/** The virtual role command of an entity action. */
export interface DevicesVirtualRoleCommandInput {
    externalId: string;
    roleKey: string;
    action: string;
    params?: Record<string, unknown>;
}

/** Who sends the command, and devices' callbacks that authorize it. */
export interface DevicesVirtualRoleCommandContext {
    actorId: string | null;
    organizationId: string;
    ipAddress?: string;
    authorizeSource(deviceExternalId: string): Promise<void>;
    /** Throws to refuse the device method an action turns into. */
    authorizeDeviceCall(call: {method: string; params: unknown}): void;
}

/** What the device answered to a virtual role command. */
export interface DevicesVirtualRoleCommandResult {
    result: unknown;
}
