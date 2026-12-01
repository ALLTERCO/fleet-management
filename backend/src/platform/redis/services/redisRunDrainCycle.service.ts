// Shared drainer-cycle guard. Wraps the per-cycle work so a single thrown
// error doesn't kill the loop IIFE: bumps a labeled cycle counter, logs,
// and sleeps the configured retry backoff before the caller continues.

import * as Observability from '../../observability/Observability';
import {sleep} from '../../shared/services/sleep';

import type {CounterName} from '../../observability/services/counters';
import type {CategoryLogger} from '../../shared/services/logging/logger';

export interface DrainCycleOptions {
    name: string;
    logger: CategoryLogger;
    retryMs: number;
    cycleErrorsCounter: CounterName;
}

export async function runDrainCycle(
    work: () => Promise<void>,
    opts: DrainCycleOptions
): Promise<void> {
    try {
        await work();
    } catch (err) {
        Observability.incrementCounter(opts.cycleErrorsCounter);
        opts.logger.error('%s drain cycle failed', opts.name, {err});
        await sleep(opts.retryMs);
    }
}
