import {HISTOGRAM_DEFS} from '../metricNames';
import {histogram} from './metrics';

const def = HISTOGRAM_DEFS.energy_query_step_seconds;

const stepSeconds = histogram({
    name: def.prometheusName,
    help: def.help,
    labelNames: ['step'] as const,
    buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30]
});

export type EnergyQueryStep =
    | 'authorize'
    | 'cache'
    | 'tariffs'
    | 'read'
    | 'merge'
    | 'price'
    | 'serialize';

// One query's step times; a step run in pieces is summed, so each step is one sample per query.
export class EnergyQuerySteps {
    readonly #seconds = new Map<EnergyQueryStep, number>();
    readonly #open = new Set<() => void>();

    /** Starts a piece of a step; the returned call ends it, and only its first call counts. */
    start(step: EnergyQueryStep): () => void {
        const startedAt = performance.now();
        const stop = (): void => {
            if (!this.#open.delete(stop)) return;
            this.#seconds.set(
                step,
                (this.#seconds.get(step) ?? 0) +
                    (performance.now() - startedAt) / 1000
            );
        };
        this.#open.add(stop);
        return stop;
    }

    /** Ends the pieces still open (the query failed in them) and records each step once. */
    record(): void {
        for (const stop of this.#open) stop();
        for (const [step, seconds] of this.#seconds) {
            stepSeconds.observe({step}, seconds);
        }
        this.#seconds.clear();
    }
}
