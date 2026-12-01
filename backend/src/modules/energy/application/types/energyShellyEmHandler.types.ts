import type {DeviceFence} from '@modules/device-connection/public/types/deviceConnection.types';
import type {DevicesRegistryFacade} from '@modules/devices/public/facade/devices.registry.facade';
import type {LiveDevice} from '@modules/devices/public/types/devices.device.types';
import type {
    callMethod,
    PoolPressure
} from '@platform/database/PostgresProvider';
import type {EmSyncPullPass} from '@platform/observability/services/emSyncStepMetrics';
import type {LiveWriteSource} from '@platform/observability/services/liveWriteLatency';
import type {Reservation} from '@platform/redis/ports';
import type {ShellyMessageIncoming} from '@platform/rpc/types';
import type {EmDataBlock} from './energyEmRecordRows.types';
import type {EmSyncBlock} from './energyEmSyncCoalescer.types';
import type {
    EmSyncPage,
    EmSyncPageWait,
    EmSyncPullAdmissionStats
} from './energyEmSyncPullAdmission.types';
import type {EmSyncRecordPush} from './energyEmSyncRecordEntry.types';
import type {
    EmSyncBufferPressure,
    EmSyncPullPauseReason
} from './energyEmSyncStream.types';

export interface EmSyncChannelLag {
    deviceId: string;
    channel: number;
    lagSeconds: number;
}

export interface EmSyncRpcBlock {
    organizationId?: string;
    keys: string[];
    data: EmDataBlock[];
    nextTs: number | undefined;
    // The connection lease that received the answer.
    fence?: DeviceFence;
}

// A GetData answer together with the ts it was asked for.
export interface EmSyncFetchedBlock extends EmSyncRpcBlock {
    requestedTs: number;
}

// A fetched page waiting for the write of its batch.
export interface EmSyncHeldPage {
    nextDate: number;
    block: EmSyncFetchedBlock;
}

export interface EmSyncPassDeps {
    startCursor: number;
    // Gap fill: stop once the pass reaches this already stored record.
    endTs?: number;
    maxIters: number;
    deadlineMs: number;
    now: () => number;
    fetchBlock: (cursor: number) => Promise<EmSyncRpcBlock | null>;
    // Writes consecutive pages to the database in one call; true once committed.
    storeBlocks: (pages: readonly EmSyncHeldPage[]) => Promise<boolean>;
    // Pages held before one write (default 1), and the rows they may add up to.
    batchPages?: number;
    batchMaxRows?: number;
    poolPressure: () => {waitingCount: number; usage: number};
    pausePct: number;
    // Live writes are slower than their target.
    latencyHot?: () => boolean;
    // Seconds and records of each stored page, for the keep-pace floor.
    onPageMeasured?: (seconds: number, records: number) => void;
    // Why the push buffer or a full disk needs pulls to stop now, or null.
    bufferPause?: () => EmSyncPullHold | null;
    caughtUpSlackS: number;
    interBatchMs: number;
    // deadlineMs is checked only between blocks; aborting the RPC bounds the slot hold time
    signal?: AbortSignal;
    // Waits until fetched pages leave room for one more; null if the pass gave up first
    reservePage?: (cursor: number) => Promise<EmSyncPage | null>;
    // Holds a fetched page's bytes and its place for the page at `cursor`, or null
    passOn?: (
        place: EmSyncPage,
        bytes: number,
        cursor: number
    ) => EmSyncPage | null;
    onYield?: (reason: EmSyncPullYieldReason) => void;
    onInvalid?: () => void;
    onAcceptedCursor?: (cursor: number) => void;
    // Times the wait before each request and the device answer.
    pass?: EmSyncPullPass;
}

export type EmSyncPullHold = EmSyncPullPauseReason | 'disk_full';

export type EmSyncPullYieldReason = 'pool' | 'latency' | EmSyncPullHold;

// One NotifyEvent "data" from an emdata:N / em1data:N component.
export interface EmRecordPush {
    device: LiveDevice;
    component: string;
    event: unknown;
}

export interface EmHandler {
    evaluate(m: ShellyMessageIncoming, device: LiveDevice): void;
    seedFromDevices(devices: ReadonlyArray<LiveDevice>): Promise<void>;
    acceptRecordPush(push: EmRecordPush): void;
}

export interface EmHandlerDependencies {
    callDbMethod: typeof callMethod;
    findDevice: DevicesRegistryFacade['getDevice'];
    getPoolPressure: () => PoolPressure;
    liveWriteP95: (source: LiveWriteSource) => number | undefined;
    // One cluster-wide catch-up place; always granted without a cap.
    reserveCatchupPass: () => Promise<Reservation>;
    readBufferPressure: () => Promise<EmSyncBufferPressure>;
    // A place for one history page, earliest deletion first.
    reservePullPage: (
        deleteAtS: number,
        wait: EmSyncPageWait
    ) => Promise<EmSyncPage | null>;
    pullAdmissionStats: () => EmSyncPullAdmissionStats;
    writePulledPage: (
        page: EmSyncBlock,
        pass?: EmSyncPullPass
    ) => Promise<boolean>;
    // A history write found the database disk full a short while ago.
    historyDiskFull: () => boolean;
    enqueueRecords: (push: EmSyncRecordPush) => Promise<boolean>;
    scheduleSyncTick: (tick: () => void, intervalMs: number) => void;
}
