import type {DbWorkPriority} from '../services/databaseDbWorkPriority.service';

export interface DbCheckoutGateOptions {
    capacity: number;
    foregroundReserve: number;
    // 0 waits forever, like pg-pool's connectionTimeoutMillis.
    waitTimeoutMs: number;
    // Milliseconds; tests pass their own clock.
    now?: () => number;
    // Permits one kind of work is entitled to (its share, not a reservation).
    workloadCaps?: Readonly<Record<string, number>>;
    // Kinds that may pass their cap on idle connections, up to every
    // background connection but one, which stays free for other work.
    borrowingWorkloads?: readonly string[];
}

export interface DbWorkloadShareSums {
    // Within the kind's cap.
    guaranteed: number;
    // Above it, on borrowed idle connections.
    borrowed: number;
}

export interface DbWorkloadOccupancy {
    // Permit-milliseconds; the rate is the average connections held.
    msHeld: DbWorkloadShareSums;
    grants: DbWorkloadShareSums;
}

// Sums kept by the gate itself, so short spikes between scrapes still count.
export interface DbCheckoutGateOccupancy {
    // Index is the number of permits in use.
    msAtInUse: number[];
    // A waiter of that priority while a connection was free.
    msWaitingWithRoom: Record<DbWorkPriority, number>;
    // Labelled kinds only; unlabelled work is the rest of msAtInUse.
    workloads: Record<string, DbWorkloadOccupancy>;
}

export interface DbCheckoutGateStats {
    inUse: number;
    foregroundWaiting: number;
    backgroundWaiting: number;
}

// One kind of work against everything else, so a kind that borrows idle
// connections can tell its own load from other work's.
export interface DbWorkloadGateStats {
    // Permits the kind holds, and its checkouts waiting at the gate.
    inUse: number;
    waiting: number;
    // Other checkouts waiting that the gate would serve first.
    othersWaiting: number;
    // Its guaranteed share and the most it may hold by borrowing.
    share: number;
    ceiling: number;
    // More permits it could be given now without passing other work.
    room: number;
}

export type DbCheckoutRelease = () => void;

// Runs in the tick the gate gives the permit or gives up, before the waiting
// call can resume.
export type DbCheckoutDecided = () => void;

export interface DbCheckoutWaiter {
    admit: (release: DbCheckoutRelease) => void;
    timer: NodeJS.Timeout | undefined;
    workload: string | undefined;
}
