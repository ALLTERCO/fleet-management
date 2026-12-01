export type EmSyncLane = 'live' | 'catchup';

// 'no_data' is a live-edge answer, not a reason to retry hard; 'deferred' fetched nothing
export type EmSyncChannelOutcome =
    | 'advanced'
    | 'deferred'
    | 'at_edge'
    | 'no_data'
    | 'failed';

export interface EmSyncCandidate {
    id: string;
    lane: EmSyncLane;
    nextEligibleTs: number;
    // Monotonic, re-stamped per completion; orders ties that one-second timestamps cannot
    seq: number;
    // Channels sync in parallel, so a device costs this many channel slots.
    channels: number;
    // Epoch s when the meter deletes the oldest record Fleet still needs; catch-up goes earliest first.
    deleteAtS: number;
    // '' for a device with no organization.
    tenant: string;
}

// Which brake a floor pass went past.
export type EmSyncBrakeReason =
    | 'buffer'
    | 'pool'
    | 'latency'
    | 'slots'
    | 'cluster';

// The gate that kept a due device from this tick's dispatch, as the planner decided it.
export type EmSyncHoldReason =
    | 'slots_full'
    | 'channels_full'
    | 'reserved_for_catchup'
    | 'catchup_reserve_full'
    | 'tenant_cap'
    | 'brake_limit'
    | 'pool_waiting'
    | 'pool_hot'
    | 'buffer_paused';

export type EmSyncHeld = Record<EmSyncLane, Record<EmSyncHoldReason, number>>;

export interface EmSyncCatchupBrake {
    // Most catch-up passes allowed; starts unlimited.
    limit: number;
    cutAtS: number;
    hot: boolean;
}

type EmSyncSlotLimitHold =
    | 'pool_waiting'
    | 'latency_high'
    | 'latency_unknown'
    | 'no_demand'
    | 'admission_waiting'
    | 'at_max';

export interface EmSyncSlotLimit {
    // Sync slots this process may fill now, between the floor and the hard maximum.
    limit: number;
    cutAtS: number;
    // Why the tick added no slot; absent when it added one.
    held?: EmSyncSlotLimitHold;
}
