// What devices asks virtual-devices about role history behind virtual devices.
// Not a Nest token: app wiring fills devices' internal slot with it before boot.
import type {
    DevicesVirtualRoleHistoryInput,
    DevicesVirtualRoleHistoryResult,
    DevicesVirtualRoleSource,
    DevicesVirtualSourceAttributed,
    DevicesVirtualSourceOrganization,
    DevicesVirtualSourceSender
} from '../types/devices.virtualRoleHistory.types';

/** The virtual role history reads devices' sensor history handlers use. */
export abstract class DevicesVirtualRoleHistory {
    /** Every role binding generation of the given virtual devices. */
    public abstract loadVirtualRoleHistorySources(
        organizationId: DevicesVirtualSourceOrganization,
        virtualDeviceListIds: readonly number[]
    ): Promise<Map<number, DevicesVirtualRoleSource[]>>;

    /** One role's history points with their provenance. */
    public abstract readVirtualDeviceRoleHistory(
        organizationId: string,
        input: DevicesVirtualRoleHistoryInput
    ): Promise<DevicesVirtualRoleHistoryResult>;

    /** Keeps a virtual device's sources only when every source is readable. */
    public abstract filterReadableVirtualSourceMap<
        T extends DevicesVirtualSourceAttributed
    >(
        sender: DevicesVirtualSourceSender,
        sources: ReadonlyMap<number, readonly T[]>,
        window?: {from: Date | string; to: Date | string}
    ): Promise<Map<number, T[]>>;
}
