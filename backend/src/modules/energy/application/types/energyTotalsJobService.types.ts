import type {EmSyncDownload} from '@platform/redis/ports';
import type {
    CostDayDbCall,
    SnapshotQuery
} from './energyCostDayJobService.types';

export interface EnergyTotalsJobDeps {
    callDb: CostDayDbCall;
    query: SnapshotQuery;
    horizonDays: number;
    batchDeviceDays: number;
    /** Meters still downloading days, by device id. */
    readDownloads: () => Promise<ReadonlyMap<number, EmSyncDownload>>;
    /** Checked before every step: false ends the run (time budget, lost lease). */
    keepGoing: () => boolean;
}
