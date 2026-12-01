// What devices' status projection asks energy for when it turns virtual
// counters and metrics into em_stats rows. App provides the adapter under this
// class and fills devices' internal slot with it while the Nest context is built.
import type {DevicesStatusEmStatsRow} from '../types/devices.statusEnergy.types';

/** Energy's reset-safe counter rule and em_stats queue, for status projection. */
export abstract class DevicesStatusEnergy {
    /** The increase since the last reading, or null for a first reading or a reset. */
    public abstract positiveDelta(current: number, last: number): number | null;

    /** Queues one em_stats row for the next write. */
    public abstract enqueueEmStatsRow(row: DevicesStatusEmStatsRow): void;
}
