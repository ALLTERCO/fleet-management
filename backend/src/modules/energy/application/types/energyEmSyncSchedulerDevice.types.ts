import type {
    EmSyncBrakeReason,
    EmSyncHeld,
    EmSyncLane
} from './energyEmSyncScheduler.types';

export interface EmSyncArming {
    lane: EmSyncLane;
    nextEligibleTs: number;
    failures: number;
}

export interface EmSyncPlan {
    dispatch: {id: string; lane: EmSyncLane}[];
    dueLive: number;
    dueCatchup: number;
    // Longest wait of due devices without a slot; the starvation detector lag gauges miss
    oldestUnpickedWaitS: number;
    channelBlocked: boolean;
    // Catch-up devices dispatched only because they are near deletion.
    floorOverrides: number;
    // The brake the floor went past; null when it went past none.
    brake: Exclude<EmSyncBrakeReason, 'cluster'> | null;
    // Due devices not dispatched, by lane and the gate that held each one.
    held: EmSyncHeld;
}

export interface EmSyncCapacityEstimate {
    liveEntriesPerSecond: number;
    recoveryEntriesPerSecond: number;
    recoverySeconds: number;
    sustainable: boolean;
}

export interface EmSyncPageCost {
    // Moving averages of this meter's measured pages.
    pageS?: number;
    recordsPerPage?: number;
}
