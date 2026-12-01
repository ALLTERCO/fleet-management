// What devices asks device-connection about the device write fence. Not a Nest
// token: app wiring fills devices' internal slot with it before boot.
import type {
    DeviceFence,
    DeviceFenceArrays,
    DeviceFenceColumns,
    FencedWrite
} from '../types/devices.fence.types';

/** The write fence helpers devices' writers and drainers call. */
export abstract class DevicesDeviceFence {
    /** The fence of the device's connection, undefined when fencing is off or unbound. */
    public abstract deviceFence(shellyID: string): DeviceFence | undefined;

    /** The fence of the device with this list id. */
    public abstract deviceFenceById(
        deviceListId: number
    ): DeviceFence | undefined;

    /** True when a value read back from a stream entry is a fence. */
    public abstract isDeviceFence(value: unknown): value is DeviceFence;

    /** True when writes carry a fence. */
    public abstract fenceWrites(): boolean;

    /** The fence mode parameters of the fenced SQL functions. */
    public abstract fenceParams(): {p_enforce: boolean; p_grace_ms: number};

    /** One entry per connection lease, for rows that name their lease. */
    public abstract fenceArrays(
        fences: Iterable<DeviceFence | undefined>
    ): DeviceFenceArrays;

    /** One entry per connection lease, as the fenced SQL functions expect. */
    public abstract fenceColumns(
        entries: Iterable<{device: number; fence: DeviceFence | undefined}>
    ): DeviceFenceColumns;

    /** Reads the fenced counts from a fenced SQL result row. */
    public abstract readFencedWrite(
        row: Record<string, unknown> | undefined
    ): FencedWrite;

    /** Counts fenced rows and, in enforce mode, closes the stale owners. */
    public abstract settleFencedWrite(path: string, result: FencedWrite): void;

    /** One fenced call per lease group; every column is row-aligned with p_device. */
    public abstract writeLeaseGroups(
        call: (
            method: string,
            params: Record<string, unknown>
        ) => Promise<unknown>,
        method: string,
        path: string,
        rows: {p_device: readonly number[]} & Record<
            string,
            readonly unknown[]
        >,
        fences: ReadonlyArray<DeviceFence | undefined>,
        params: Record<string, unknown>
    ): Promise<Record<string, unknown>[]>;
}
