import {Injectable} from '@nestjs/common';
import {Pool, type PoolClient, PoolConfig} from 'pg';

import {
    claimDbCallTiming,
    type DbCallTiming,
    markCheckoutFailed,
    markDbCall
} from './databaseDbCallTiming.service';
import {DbCheckoutGate} from './databaseDbCheckoutGate.service';
import {DbCheckoutGateFactory} from './databaseDbCheckoutGateFactory.service';
import {
    currentDbWorkload,
    currentDbWorkPriority,
    type DbWorkPriority
} from './databaseDbWorkPriority.service';

import type {
    DbCheckoutGateOccupancy,
    DbCheckoutGateOptions,
    DbCheckoutGateStats,
    DbCheckoutRelease,
    DbWorkloadGateStats
} from '../types/databaseDbCheckoutGate.types';

export type {
    DbCheckoutDecided,
    DbCheckoutGateOccupancy,
    DbCheckoutGateOptions,
    DbCheckoutGateStats,
    DbCheckoutRelease,
    DbWorkloadGateStats,
    DbWorkloadOccupancy,
    DbWorkloadShareSums
} from '../types/databaseDbCheckoutGate.types';
export {DbCheckoutGate, DbCheckoutGateFactory};

function noop(): void {}

type PoolConnectCallback = (
    err: Error | undefined,
    client: PoolClient | undefined,
    done: (release?: Error | boolean) => void
) => void;

function asError(error: unknown): Error {
    return error instanceof Error ? error : new Error(String(error));
}

export interface DbCheckedOutStats {
    foregroundCheckedOut: number;
    backgroundCheckedOut: number;
}

interface CheckoutReturn {
    releaseGate: DbCheckoutRelease;
    timing: DbCallTiming | undefined;
    // Runs once, when the connection goes back.
    onReturn: () => void;
}

// The permit follows the connection back to the pool, after pg-pool has
// made it idle, so the next admitted waiter finds it there.
function releaseGateWithClient(
    client: PoolClient,
    {releaseGate, timing, onReturn}: CheckoutReturn
): void {
    const releaseClient = client.release;
    let returned = false;
    client.release = (err?: Error | boolean) => {
        markDbCall(timing, 'releasedAt');
        if (!returned) {
            returned = true;
            onReturn();
        }
        try {
            releaseClient(err);
        } finally {
            releaseGate();
        }
    };
}

export interface DbWorkloadShares {
    caps?: DbCheckoutGateOptions['workloadCaps'];
    borrowing?: DbCheckoutGateOptions['borrowingWorkloads'];
}

// pg-pool's own query() checks out through connect(), so one override covers
// single statements and transactions alike.
/** What PriorityPool offers its takers. */
export interface PriorityPoolContract
    extends Pick<
        PriorityPool,
        | 'connect'
        | 'gateStats'
        | 'gateOccupancy'
        | 'workloadGateStats'
        | 'checkedOutStats'
    > {}

@Injectable()
export class PriorityPool extends Pool implements PriorityPoolContract {
    private readonly gate: DbCheckoutGate;
    private readonly checkedOut: Record<DbWorkPriority, number> = {
        foreground: 0,
        background: 0
    };

    constructor(
        config: PoolConfig,
        foregroundReserve: number,
        workloads: DbWorkloadShares,
        gates: DbCheckoutGateFactory
    ) {
        super(config);
        // A pool smaller than the budget (tools, tests) still serves background.
        const spare = Math.max(0, this.options.max - 1);
        this.gate = gates.create({
            capacity: this.options.max,
            foregroundReserve: Math.min(foregroundReserve, spare),
            waitTimeoutMs: this.options.connectionTimeoutMillis ?? 0,
            workloadCaps: workloads.caps,
            borrowingWorkloads: workloads.borrowing
        });
    }

    override connect(): Promise<PoolClient>;
    override connect(callback: PoolConnectCallback): void;
    override connect(
        callback?: PoolConnectCallback
    ): Promise<PoolClient> | undefined {
        const timing = claimDbCallTiming();
        const checkout = this.checkout(timing);
        if (!callback) return checkout;
        // pg-pool's own query() sends its statement from this callback.
        checkout.then(
            (client) => {
                markDbCall(timing, 'checkoutResumedAt');
                callback(undefined, client, client.release);
            },
            (error: unknown) => callback(asError(error), undefined, noop)
        );
        return undefined;
    }

    gateStats(): DbCheckoutGateStats {
        return this.gate.stats();
    }

    gateOccupancy(): DbCheckoutGateOccupancy {
        return this.gate.occupancy();
    }

    workloadGateStats(workload: string): DbWorkloadGateStats {
        return this.gate.workloadStats(workload);
    }

    checkedOutStats(): DbCheckedOutStats {
        return {
            foregroundCheckedOut: this.checkedOut.foreground,
            backgroundCheckedOut: this.checkedOut.background
        };
    }

    private async checkout(
        timing: DbCallTiming | undefined
    ): Promise<PoolClient> {
        const priority = currentDbWorkPriority();
        let releaseGate: DbCheckoutRelease;
        try {
            releaseGate = await this.gate.acquire(
                priority,
                () => markDbCall(timing, 'gateDoneAt'),
                currentDbWorkload()
            );
        } catch (error) {
            markCheckoutFailed(timing);
            throw error;
        }
        markDbCall(timing, 'gateResumedAt');
        try {
            const client = await this.handOver(priority, timing);
            releaseGateWithClient(client, {
                releaseGate,
                timing,
                onReturn: () => this.checkedOut[priority]--
            });
            return client;
        } catch (error) {
            markCheckoutFailed(timing);
            releaseGate();
            throw error;
        }
    }

    // pg-pool calls a connect callback in the tick it hands the connection
    // over; its promise would resolve later, behind other queued work.
    private handOver(
        priority: DbWorkPriority,
        timing: DbCallTiming | undefined
    ): Promise<PoolClient> {
        return new Promise((resolve, reject) => {
            super.connect((error, client) => {
                markDbCall(timing, 'checkoutDoneAt');
                if (!client) {
                    reject(error);
                    return;
                }
                this.checkedOut[priority]++;
                resolve(client);
            });
        });
    }
}

export interface PoolStatsLike {
    totalCount?: number;
    idleCount?: number;
    waitingCount?: number;
}

export interface PriorityPoolStats
    extends DbCheckoutGateStats,
        DbCheckedOutStats {
    totalCount: number;
    idleCount: number;
    // Every checkout still waiting, in the gate or in pg-pool's own queue.
    waitingCount: number;
}

const NO_GATE: DbCheckoutGateStats = {
    inUse: 0,
    foregroundWaiting: 0,
    backgroundWaiting: 0
};

const NONE_CHECKED_OUT: DbCheckedOutStats = {
    foregroundCheckedOut: 0,
    backgroundCheckedOut: 0
};

export function priorityPoolStats(pool: PoolStatsLike): PriorityPoolStats {
    const priority = pool instanceof PriorityPool;
    const gate = priority ? pool.gateStats() : NO_GATE;
    return {
        ...gate,
        ...(priority ? pool.checkedOutStats() : NONE_CHECKED_OUT),
        totalCount: pool.totalCount ?? 0,
        idleCount: pool.idleCount ?? 0,
        waitingCount:
            (pool.waitingCount ?? 0) +
            gate.foregroundWaiting +
            gate.backgroundWaiting
    };
}
