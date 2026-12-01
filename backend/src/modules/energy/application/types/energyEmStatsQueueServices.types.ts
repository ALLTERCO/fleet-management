import type {EmStatsRow} from './energyEmStatsQueue.types';

// Rows are per whole second, so same-second frames merge: delta tags add, others keep last

export interface QueuedRow {
    row: EmStatsRow;
    // Already held back by one timed drain; the next one writes it.
    carried: boolean;
}
