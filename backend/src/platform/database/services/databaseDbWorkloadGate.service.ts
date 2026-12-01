import {Injectable} from '@nestjs/common';

import type {
    DbCheckoutWaiter,
    DbWorkloadGateStats
} from '../types/databaseDbCheckoutGate.types';
import type {DbWorkPriority} from './databaseDbWorkPriority.service';

/** What DbWorkloadGate offers its takers. */
export interface DbWorkloadGateContract
    extends Pick<
        DbWorkloadGate,
        'workloadInUse' | 'workloadStats' | 'workloadCeiling'
    > {}

/** The per-kind side of the checkout gate: guaranteed shares, borrowing and the queue questions that ask them. */
@Injectable()
export class DbWorkloadGate implements DbWorkloadGateContract {
    protected readonly waiting: Record<DbWorkPriority, DbCheckoutWaiter[]> = {
        foreground: [],
        background: []
    };
    protected inUse = 0;
    protected readonly inUseByWorkload = new Map<string, number>();
    protected readonly workloadCaps: Readonly<Record<string, number>>;
    // Above the cap only for borrowing kinds.
    protected readonly workloadCeilings: Readonly<Record<string, number>>;

    constructor(
        workloadCaps: Readonly<Record<string, number>>,
        ceilings: Readonly<Record<string, number>>,
        protected readonly backgroundLimit: number
    ) {
        this.workloadCaps = workloadCaps;
        this.workloadCeilings = ceilings;
    }

    workloadInUse(): Record<string, number> {
        return Object.fromEntries(
            [...this.inUseByWorkload].filter(([, count]) => count > 0)
        );
    }

    workloadStats(workload: string): DbWorkloadGateStats {
        const all = [...this.waiting.foreground, ...this.waiting.background];
        const waiting = all.filter((w) => w.workload === workload).length;
        const othersWaiting = all.filter(
            (w) => w.workload !== workload && this.entitled(w.workload)
        ).length;
        const inUse = this.held(workload);
        const share = Math.min(this.cap(workload), this.backgroundLimit);
        const ceiling = this.workloadCeilings[workload] ?? share;
        const free =
            othersWaiting > 0
                ? share - inUse
                : Math.min(ceiling - inUse, this.backgroundLimit - this.inUse);
        return {
            inUse,
            waiting,
            othersWaiting,
            share,
            ceiling,
            room: Math.max(0, free - waiting)
        };
    }

    // Most permits the kind may hold; undefined when it has no cap.
    workloadCeiling(workload: string): number | undefined {
        return this.workloadCeilings[workload];
    }

    protected held(workload: string): number {
        return this.inUseByWorkload.get(workload) ?? 0;
    }

    protected cap(workload: string): number {
        return this.workloadCaps[workload] ?? Number.POSITIVE_INFINITY;
    }

    // Within the kind's guaranteed share; unlabelled work always is.
    protected entitled(workload: string | undefined): boolean {
        return (
            workload === undefined || this.held(workload) < this.cap(workload)
        );
    }

    protected mayBorrow(workload: string | undefined): boolean {
        if (workload === undefined) return false;
        const ceiling = this.workloadCeilings[workload];
        return ceiling !== undefined && this.held(workload) < ceiling;
    }

    // Only a connection no entitled waiter of either priority can use, and
    // never one of the foreground reserve.
    protected canBorrow(): boolean {
        return (
            !this.hasEntitled('foreground') &&
            !this.hasEntitled('background') &&
            this.inUse < this.backgroundLimit
        );
    }

    // Waiters held only by their own kind's cap do not hold back the queue.
    protected firstEntitled(priority: DbWorkPriority): number {
        return this.waiting[priority].findIndex((waiter) =>
            this.entitled(waiter.workload)
        );
    }

    protected firstBorrower(priority: DbWorkPriority): number {
        return this.waiting[priority].findIndex(
            (waiter) =>
                !this.entitled(waiter.workload) &&
                this.mayBorrow(waiter.workload)
        );
    }

    protected hasEntitled(priority: DbWorkPriority): boolean {
        return this.firstEntitled(priority) >= 0;
    }
}
