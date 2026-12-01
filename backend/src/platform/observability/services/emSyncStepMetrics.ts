import {HISTOGRAM_DEFS} from '../metricNames';
import {histogram} from './metrics';

const def = HISTOGRAM_DEFS.em_sync_step_seconds;

const stepSeconds = histogram({
    name: def.prometheusName,
    help: def.help,
    labelNames: ['step', 'link'] as const,
    buckets: [
        0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 300
    ]
});

export const EM_SYNC_STEPS = [
    'queue',
    'prepare',
    'wait',
    'device',
    'parse',
    'write_wait',
    'write'
] as const;

export type EmSyncStep = (typeof EM_SYNC_STEPS)[number];

/** The meter held-range check, one sample per device sync that asks the meter; no channel pass counts it. */
export function observeEmMeterCheck(link: string, seconds: number): void {
    stepSeconds.observe({step: 'meter_check', link}, seconds);
}

/** One database call of the shared history writer, whatever passes its pages came from. */
export function observeEmSyncWrite(link: string, seconds: number): void {
    stepSeconds.observe({step: 'write', link}, seconds);
}

/** Where a device dispatch waited before its pass, one sample per step per dispatch; for a pass that runs they add up to its queue. */
export function observeEmSyncQueue(
    link: string,
    seconds: {tick: number; held: number; lock: number; place: number}
): void {
    for (const [step, s] of Object.entries(seconds)) {
        stepSeconds.observe({step: `queue_${step}`, link}, s);
    }
}

// One channel pull pass. Laps run back to back from the pass start, so every step but queue adds up to the pass time.
export class EmSyncPullPass {
    readonly seconds: Record<EmSyncStep, number> = {
        queue: 0,
        prepare: 0,
        wait: 0,
        device: 0,
        parse: 0,
        write_wait: 0,
        write: 0
    };
    // Database rows stored by the pass, for its log line.
    rows = 0;
    readonly link: string;
    readonly #startedAt: number;
    #lapAt: number;

    /** `startedAt` (performance.now()) is the device's sync start, so the device's own reads count in the pass. */
    constructor(link: string, startedAt = performance.now()) {
        this.link = link;
        this.#startedAt = startedAt;
        this.#lapAt = startedAt;
    }

    /** Records the time since the previous lap, or the pass start, as one sample of `step`; unsampled, it counts for this pass only. */
    lap(step: EmSyncStep, sample = true): void {
        const now = performance.now();
        const seconds = (now - this.#lapAt) / 1000;
        this.#lapAt = now;
        if (sample) this.observe(step, seconds);
        else this.seconds[step] += seconds;
    }

    observe(step: EmSyncStep, seconds: number): void {
        this.seconds[step] += seconds;
        stepSeconds.observe({step, link: this.link}, seconds);
    }

    /** "pass_s=1.234 queue_s=0.500 ..." for the pass log line. */
    format(): string {
        const passS = (performance.now() - this.#startedAt) / 1000;
        return [
            `pass_s=${passS.toFixed(3)}`,
            ...EM_SYNC_STEPS.map((s) => `${s}_s=${this.seconds[s].toFixed(3)}`)
        ].join(' ');
    }
}
