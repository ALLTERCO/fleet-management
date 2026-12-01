import type {
    VirtualDeviceBindingDto,
    VirtualDeviceKind
} from '../../../../types/api/virtualdevice';

/** One active binding row: a virtual device role bound to a source. */
export interface VirtualEntityBinding {
    device_list_id: number;
    external_id: string;
    organization_id: string;
    kind: VirtualDeviceKind;
    role_key: string;
    source_device_list_id: number;
    source_external_id: string;
    source_component_key: string;
    writable: boolean | null;
    required: boolean | null;
    source_snapshot_json: Record<string, unknown> | null;
    role_metadata_json: Record<string, unknown> | null;
    transform_json: Record<string, unknown> | null;
    unit: string | null;
    value_type: string | null;
}

/** Loads every active binding row of one organization. */
export type ProjectionBindingLoader = (
    organizationId: string
) => Promise<readonly VirtualEntityBinding[]>;

/** The virtual devices that read one source, with their binding rows. */
export interface ProjectionBindings {
    /** Changes on every binding or grant change; compare it, do not order it. */
    version: number;
    owners: readonly string[];
    /** Every binding of every owner, in listVirtualEntities order. */
    bindings: readonly VirtualEntityBinding[];
}

/** One active binding of a virtual device role to its source component. */
export interface ActiveVirtualDeviceBinding {
    virtualDeviceListId: number;
    roleKey: string;
    sourceDeviceListId: number;
    sourceExternalId: string;
    sourceComponentKey: string;
    mode: VirtualDeviceBindingDto['mode'];
    valueType: string | null;
    writable: boolean | null;
    required: boolean | null;
    unit: string | null;
    sourceSnapshot: Record<string, unknown> | null;
    roleMetadata: Record<string, unknown> | null;
    transformJson: Record<string, unknown> | null;
}

/** The database access the active binding read needs. */
export interface ActiveBindingReadDeps {
    queryRows<T = unknown>(
        sql: string,
        params?: readonly unknown[]
    ): Promise<Array<T>>;
}
