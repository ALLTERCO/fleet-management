import {Injectable} from '@nestjs/common';

import {DbCheckoutGateOptions} from '../types/databaseDbCheckoutGate.types';
import {DbCheckoutTimeoutError} from '../types/databaseDbCheckoutTimeoutError.types';
import {
    backgroundLimitOf,
    borrowCeilings,
    chargeOccupancy,
    countGrant,
    newOccupancyState,
    type OccupancyState,
    type OccupancyView,
    occupancySnapshot
} from '../utils/databaseCheckoutOccupancy.util';
import {DbWorkloadGate} from './databaseDbWorkloadGate.service';

import type {
    DbCheckoutDecided,
    DbCheckoutGateOccupancy,
    DbCheckoutGateStats,
    DbCheckoutRelease,
    DbCheckoutWaiter,
    DbWorkloadGateStats
} from '../types/databaseDbCheckoutGate.types';
import type {DbWorkPriority} from './databaseDbWorkPriority.service';

// A bulkhead inside one pg pool: background work may use every connection
// except the foreground reserve, and a waiting user request is served before
// waiting background work, except that background gets at least one grant in
// every `capacity` while both wait, so user load cannot starve it. The gate is
// taken once per checkout, so the statements of a held transaction never
// queue on it. A kind's cap is its guaranteed share; a borrowing kind may go
// past it only onto connections nothing else waits for (work-conserving, like
// a cgroup weight beside a hard cpu.max), and gets none above its share while
// other work waits, so it shrinks back as its calls finish.

function noop(): void {}

export interface DbCheckoutGateContract
    extends Pick<
        DbCheckoutGate,
        | 'occupancy'
        | 'acquire'
        | 'workloadInUse'
        | 'workloadStats'
        | 'workloadCeiling'
        | 'stats'
    > {}

@Injectable()
export class DbCheckoutGate
    extends DbWorkloadGate
    implements DbCheckoutGateContract
{
    private readonly capacity: number;
    private readonly waitTimeoutMs: number;
    // One background grant in every this many while both queues wait.
    private readonly backgroundEvery: number;
    // Foreground grants made in a row while background waited.
    private foregroundStreak = 0;
    private readonly now: () => number;
    private readonly occupancyState: OccupancyState;
    private readonly occupancyView: OccupancyView;

    constructor(options: DbCheckoutGateOptions) {
        const {capacity, foregroundReserve} = options;
        const backgroundLimit = backgroundLimitOf(capacity, foregroundReserve);
        const caps = options.workloadCaps ?? {};
        super(
            caps,
            borrowCeilings(
                caps,
                options.borrowingWorkloads ?? [],
                backgroundLimit
            ),
            backgroundLimit
        );
        this.capacity = capacity;
        // Scales with the pool: 1 in 10 of a 10-connection pool, and a small
        // pool with little turnover still moves background along.
        this.backgroundEvery = Math.max(2, capacity);
        this.waitTimeoutMs = options.waitTimeoutMs;
        this.now = options.now ?? (() => performance.now());
        this.occupancyState = newOccupancyState(capacity, this.now());
        this.occupancyView = {
            capacity,
            backgroundLimit: this.backgroundLimit,
            inUse: () => this.inUse,
            entitledWaiting: (priority) => this.hasEntitled(priority),
            inUseByWorkload: this.inUseByWorkload,
            cap: (workload) => this.cap(workload)
        };
    }

    occupancy(): DbCheckoutGateOccupancy {
        this.account();
        return occupancySnapshot(this.occupancyState);
    }

    // Called before every change of permits in use or of the queues.
    private account(): void {
        chargeOccupancy(this.occupancyState, this.now(), this.occupancyView);
    }

    acquire(
        priority: DbWorkPriority,
        onDecided: DbCheckoutDecided = noop,
        workload?: string
    ): Promise<DbCheckoutRelease> {
        if (this.canAdmitNow(priority, workload)) {
            const release = this.grant(priority, workload);
            onDecided();
            return Promise.resolve(release);
        }
        return this.enqueue(priority, onDecided, workload);
    }

    // A new caller never passes a waiter of its own standing.
    private canAdmitNow(
        priority: DbWorkPriority,
        workload: string | undefined
    ): boolean {
        if (this.entitled(workload)) {
            return !this.hasEntitled(priority) && this.canAdmit(priority);
        }
        return (
            this.mayBorrow(workload) &&
            this.firstBorrower(priority) < 0 &&
            this.canBorrow()
        );
    }

    stats(): DbCheckoutGateStats {
        return {
            inUse: this.inUse,
            foregroundWaiting: this.waiting.foreground.length,
            backgroundWaiting: this.waiting.background.length
        };
    }

    // While background is due, users wait for the release that lets it in
    // without touching the reserve.
    private backgroundDue(): boolean {
        return (
            this.hasEntitled('background') &&
            this.foregroundStreak >= this.backgroundEvery - 1
        );
    }

    private canAdmit(priority: DbWorkPriority): boolean {
        if (priority === 'foreground') {
            return this.inUse < this.capacity && !this.backgroundDue();
        }
        return (
            (!this.hasEntitled('foreground') || this.backgroundDue()) &&
            this.inUse < this.backgroundLimit
        );
    }

    private grant(
        priority: DbWorkPriority,
        workload: string | undefined
    ): DbCheckoutRelease {
        if (priority === 'foreground' && this.hasEntitled('background')) {
            this.foregroundStreak++;
        } else {
            this.foregroundStreak = 0;
        }
        return this.take(workload);
    }

    private take(workload: string | undefined): DbCheckoutRelease {
        this.account();
        this.inUse++;
        this.countWorkload(workload, 1);
        let released = false;
        return () => {
            if (released) return;
            released = true;
            this.account();
            this.inUse--;
            this.countWorkload(workload, -1);
            this.admitWaiters();
        };
    }

    private countWorkload(workload: string | undefined, change: number): void {
        if (workload === undefined) return;
        if (change > 0) this.countGrant(workload);
        this.inUseByWorkload.set(workload, this.held(workload) + change);
    }

    private countGrant(workload: string): void {
        countGrant(this.occupancyState, workload, this.entitled(workload));
    }

    private admitWaiters(): void {
        for (;;) {
            const next = this.nextToAdmit();
            if (!next) return;
            this.account();
            const [waiter] = this.waiting[next.priority].splice(next.index, 1);
            clearTimeout(waiter.timer);
            waiter.admit(this.grant(next.priority, waiter.workload));
        }
    }

    private nextToAdmit(): {priority: DbWorkPriority; index: number} | null {
        const order: DbWorkPriority[] = this.backgroundDue()
            ? ['background', 'foreground']
            : ['foreground', 'background'];
        for (const priority of order) {
            const index = this.firstEntitled(priority);
            if (index >= 0 && this.canAdmit(priority)) {
                return {priority, index};
            }
        }
        return this.nextBorrower();
    }

    private nextBorrower(): {priority: DbWorkPriority; index: number} | null {
        if (!this.canBorrow()) return null;
        for (const priority of ['foreground', 'background'] as const) {
            const index = this.firstBorrower(priority);
            if (index >= 0) return {priority, index};
        }
        return null;
    }

    private enqueue(
        priority: DbWorkPriority,
        onDecided: DbCheckoutDecided,
        workload: string | undefined
    ): Promise<DbCheckoutRelease> {
        const queue = this.waiting[priority];
        return new Promise((resolve, reject) => {
            const admit = (release: DbCheckoutRelease) => {
                onDecided();
                resolve(release);
            };
            const waiter: DbCheckoutWaiter = {
                admit,
                timer: undefined,
                workload
            };
            if (this.waitTimeoutMs > 0) {
                waiter.timer = setTimeout(() => {
                    this.account();
                    queue.splice(queue.indexOf(waiter), 1);
                    onDecided();
                    reject(new DbCheckoutTimeoutError());
                    // A due background waiter that gave up held users back.
                    this.admitWaiters();
                }, this.waitTimeoutMs);
                waiter.timer.unref();
            }
            this.account();
            queue.push(waiter);
        });
    }
}
