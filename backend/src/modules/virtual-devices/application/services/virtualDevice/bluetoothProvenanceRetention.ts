import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../../platform/config/tuning';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {
    type LeaderPollHandle,
    LeaderPollWorker
} from '../../../../../platform/shared/workers/leaderPollWorker';
import {deleteExpiredBluetoothProvenance} from './bluetoothProvenance';

const LEADER_NAME = 'blu-provenance-retention';
const SWEEP_INTERVAL_MS = 10 * 60_000;
// Up to 40,000 rows per sweep: short transactions, well above the write rate.
const DELETE_BATCH_SIZE = 2_000;
const DELETE_MAX_BATCHES = 20;

/** Background work with a start, a stop and a sweep, as the app boot drives it. */
export interface BluetoothProvenanceRetentionBackgroundWork {
    start(): Promise<void>;
    stop(): void;
    sweepExpiredBluetoothProvenance(): Promise<number>;
}

/** Leader-only sweep that removes expired BLU provenance rows. */
@Injectable()
export class BluetoothProvenanceRetention
    implements BluetoothProvenanceRetentionBackgroundWork
{
    private readonly logger = getLogger('blu-provenance-retention');

    private readonly worker: LeaderPollHandle;

    public constructor(private readonly leaderPollWorker: LeaderPollWorker) {
        this.worker = this.leaderPollWorker.createLeaderPollWorker({
            leaderName: LEADER_NAME,
            logger: this.logger,
            pollIntervalMs: () => SWEEP_INTERVAL_MS,
            tick: () => this.sweepExpiredBluetoothProvenance()
        });
    }

    public async start(): Promise<void> {
        await this.worker.start();
    }

    public stop(): void {
        this.worker.stop();
    }

    public async sweepExpiredBluetoothProvenance(): Promise<number> {
        const deleted = await deleteExpiredBluetoothProvenance({
            retentionDays: tuning.virtualDevice.bluProvenanceRetentionDays,
            batchSize: DELETE_BATCH_SIZE,
            maxBatches: DELETE_MAX_BATCHES
        });
        if (deleted > 0) {
            this.logger.info('removed %d expired BLU provenance rows', deleted);
        }
        return deleted;
    }
}
