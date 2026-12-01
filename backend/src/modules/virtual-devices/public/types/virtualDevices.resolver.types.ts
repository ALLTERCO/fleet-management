import type {SourceSnapshot} from './virtualDevices.readModel.types';

/** The database and live status access the virtual entity resolver needs. */
export interface VirtualEntityResolverDeps {
    queryRows<T = unknown>(
        sql: string,
        params?: readonly unknown[]
    ): Promise<Array<T>>;
    getSourceSnapshot(
        externalId: string
    ): SourceSnapshot | null | Promise<SourceSnapshot | null>;
}

/** Which virtual entities of an organization to list, and which page. */
export interface VirtualEntityListInput {
    organizationId: string;
    deviceExternalIds?: readonly string[];
    sourceDeviceExternalIds?: readonly string[];
    limit?: number;
    offset?: number;
}
