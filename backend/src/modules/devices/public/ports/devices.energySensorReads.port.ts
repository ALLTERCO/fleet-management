// What devices asks energy about the tenant rule and scope of sensor reads.
// App provides the adapter under this class and fills devices' internal slot
// with it while the Nest context is built.
import type {
    DevicesResolvedScope,
    DevicesScopeSelector,
    DevicesScopeSender,
    DevicesScopeShellyIDsQuery,
    DevicesScopeSource,
    DevicesSensorEventsQuery,
    DevicesSensorEventsRow,
    DevicesSensorNumericQuery,
    DevicesSensorNumericRow,
    DevicesSensorSenderCapabilities
} from '../types/devices.energySensorReads.types';
import type {DevicesVirtualSourceOrganization} from '../types/devices.virtualRoleHistory.types';

/** The energy rules devices' sensor handlers apply. */
export abstract class DevicesEnergySensorReads {
    /**
     * The organization a virtual source read is scoped to: the id, or the
     * cross-organization marker for a sender allowed to cross; throws energy's
     * OrgScopeRequired RpcError otherwise.
     */
    public abstract virtualSourceOrganization(
        organizationId: string | null | undefined,
        sender: DevicesSensorSenderCapabilities
    ): DevicesVirtualSourceOrganization;

    /**
     * The devices the sender may read for the selector, resolved through the
     * given scope source; throws energy's permission RpcErrors on a refusal.
     */
    public abstract resolveScope(
        sender: DevicesScopeSender,
        selector: DevicesScopeSelector,
        scopeSource: DevicesScopeSource
    ): Promise<DevicesResolvedScope>;

    /** Whether the sender may read across organizations. */
    public abstract senderCanCrossOrganizations(
        sender: DevicesSensorSenderCapabilities
    ): boolean;

    /** Discrete sensor events read through the default sensor store. */
    public abstract queryDefaultSensorEvents(
        opts: DevicesSensorEventsQuery
    ): Promise<DevicesSensorEventsRow[]>;

    /** Numeric sensor rollups read through the default sensor store. */
    public abstract queryDefaultSensorNumeric(
        opts: DevicesSensorNumericQuery
    ): Promise<DevicesSensorNumericRow[]>;

    /** The shellyIDs of a scope, resolved through the default device lookups. */
    public abstract resolveDefaultScopeShellyIDs(
        opts: DevicesScopeShellyIDsQuery
    ): Promise<string[]>;

    /** A group's devices, resolved through the default device lookups. */
    public abstract resolveDefaultGroupDevices(
        groupId: number,
        organizationId: string
    ): Promise<DevicesResolvedScope>;

    /** The named devices, resolved through the default device lookups. */
    public abstract resolveDefaultDevices(
        shellyIDs: readonly string[]
    ): Promise<DevicesResolvedScope>;

    /** The fleet-wide device set, from the default device lookups. */
    public abstract resolveDefaultFleetDevices(): Promise<DevicesResolvedScope>;
}
