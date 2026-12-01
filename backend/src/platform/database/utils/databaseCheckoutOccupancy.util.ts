import type {
    DbCheckoutGateOccupancy,
    DbWorkloadOccupancy
} from '../types/databaseDbCheckoutGate.types';

type Priority = keyof DbCheckoutGateOccupancy['msWaitingWithRoom'];

/** What the gate's accounting keeps between changes of permits and queues. */
export interface OccupancyState {
    accountedAt: number;
    msAtInUse: number[];
    msWaitingWithRoom: Record<Priority, number>;
    workloadSums: Map<string, DbWorkloadOccupancy>;
}

/** What the accounting reads from the gate each time it charges. */
export interface OccupancyView {
    capacity: number;
    backgroundLimit: number;
    inUse(): number;
    // A waiter of that priority the gate would serve now.
    entitledWaiting(priority: Priority): boolean;
    inUseByWorkload: ReadonlyMap<string, number>;
    cap(workload: string): number;
}

export function newOccupancyState(
    capacity: number,
    now: number
): OccupancyState {
    return {
        accountedAt: now,
        msAtInUse: new Array(capacity + 1).fill(0),
        msWaitingWithRoom: {foreground: 0, background: 0},
        workloadSums: new Map()
    };
}

function emptyWorkloadOccupancy(): DbWorkloadOccupancy {
    return {
        msHeld: {guaranteed: 0, borrowed: 0},
        grants: {guaranteed: 0, borrowed: 0}
    };
}

function copyWorkloadOccupancy(sums: DbWorkloadOccupancy): DbWorkloadOccupancy {
    return {msHeld: {...sums.msHeld}, grants: {...sums.grants}};
}

export function sumsOf(
    state: OccupancyState,
    workload: string
): DbWorkloadOccupancy {
    let sums = state.workloadSums.get(workload);
    if (!sums) {
        sums = emptyWorkloadOccupancy();
        state.workloadSums.set(workload, sums);
    }
    return sums;
}

export function countGrant(
    state: OccupancyState,
    workload: string,
    entitled: boolean
): void {
    const grants = sumsOf(state, workload).grants;
    if (entitled) grants.guaranteed++;
    else grants.borrowed++;
}

// Charges the time since the last change to the state that held during it.
export function chargeOccupancy(
    state: OccupancyState,
    now: number,
    view: OccupancyView
): void {
    const elapsed = now - state.accountedAt;
    state.accountedAt = now;
    if (elapsed <= 0) return;
    const inUse = view.inUse();
    state.msAtInUse[inUse] += elapsed;
    if (view.entitledWaiting('foreground') && inUse < view.capacity) {
        state.msWaitingWithRoom.foreground += elapsed;
    }
    if (view.entitledWaiting('background') && inUse < view.backgroundLimit) {
        state.msWaitingWithRoom.background += elapsed;
    }
    for (const [workload, held] of view.inUseByWorkload) {
        if (held === 0) continue;
        const guaranteed = Math.min(held, view.cap(workload));
        const sums = sumsOf(state, workload).msHeld;
        sums.guaranteed += guaranteed * elapsed;
        sums.borrowed += (held - guaranteed) * elapsed;
    }
}

export function occupancySnapshot(
    state: OccupancyState
): DbCheckoutGateOccupancy {
    return {
        msAtInUse: [...state.msAtInUse],
        msWaitingWithRoom: {...state.msWaitingWithRoom},
        workloads: Object.fromEntries(
            [...state.workloadSums].map(([workload, sums]) => [
                workload,
                copyWorkloadOccupancy(sums)
            ])
        )
    };
}

// Every background connection but one, never less than the cap.
export function borrowCeilings(
    caps: Readonly<Record<string, number>>,
    borrowing: readonly string[],
    backgroundLimit: number
): Readonly<Record<string, number>> {
    const ceilings: Record<string, number> = {...caps};
    for (const workload of borrowing) {
        const cap = caps[workload];
        if (cap === undefined) continue;
        ceilings[workload] = Math.max(cap, backgroundLimit - 1);
    }
    return ceilings;
}

/** Connections background work may use; the foreground reserve is the rest. */
export function backgroundLimitOf(
    capacity: number,
    foregroundReserve: number
): number {
    if (foregroundReserve < 0 || foregroundReserve >= capacity) {
        throw new RangeError(
            `foreground reserve ${foregroundReserve} must leave background at least one of ${capacity} connections`
        );
    }
    return capacity - foregroundReserve;
}
