import {AsyncLocalStorage} from 'node:async_hooks';

import {Injectable} from '@nestjs/common';

import type {
    DbCallMark,
    DbCallTiming,
    DbHoldListener
} from '../types/databaseCallTiming.types';

/** What DatabaseCallTimingScope offers its takers. */
export interface DatabaseCallTimingScopeContract
    extends Pick<
        DatabaseCallTimingScope,
        'onHoldChange' | 'mark' | 'markCheckoutFailed' | 'run' | 'claim'
    > {}

/** Holds the hold listener and the async scope that hands a call timing to the pool checkout. */
@Injectable()
export class DatabaseCallTimingScope
    implements DatabaseCallTimingScopeContract
{
    private holdListener: DbHoldListener | undefined;
    private readonly checkoutScope = new AsyncLocalStorage<DbCallTiming>();

    // The metrics module listens; this module imports nothing from it.
    onHoldChange(listener: DbHoldListener | undefined): void {
        this.holdListener = listener;
    }

    // Each hold starts once and ends once, however often release is called.
    private setHolding(timing: DbCallTiming, holding: boolean): void {
        if ((timing.holding ?? false) === holding) return;
        timing.holding = holding;
        this.holdListener?.(timing, holding);
    }

    mark(timing: DbCallTiming | undefined, mark: DbCallMark): void {
        if (!timing) return;
        timing[mark] = performance.now();
        if (mark === 'checkoutDoneAt') this.setHolding(timing, true);
        else if (mark === 'releasedAt') this.setHolding(timing, false);
    }

    // A failed checkout has no round trip; only its waits are real.
    markCheckoutFailed(timing: DbCallTiming | undefined): void {
        if (!timing) return;
        timing.checkoutFailed = true;
        this.setHolding(timing, false);
    }

    // A pool checkout started in the body records its waits on the timing.
    run<T>(
        timing: DbCallTiming | undefined,
        body: () => Promise<T>
    ): Promise<T> {
        return timing ? this.checkoutScope.run(timing, body) : body();
    }

    // Only the first checkout in the scope owns the timing. A pooled socket
    // opened inside the scope keeps it, so later work there must not reuse it.
    claim(): DbCallTiming | undefined {
        const timing = this.checkoutScope.getStore();
        if (!timing || timing.claimed) return undefined;
        timing.claimed = true;
        return timing;
    }
}
