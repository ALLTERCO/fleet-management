import {
    type EventLoopUtilization,
    type IntervalHistogram,
    monitorEventLoopDelay,
    performance
} from 'node:perf_hooks';

import {Injectable} from '@nestjs/common';

// Loop delay and utilization for one scrape window: each read resets them,
// so a 1 s scrape shows that second instead of a lifetime blend.

const DELAY_RESOLUTION_MS = 1;
const NS_PER_SECOND = 1e9;

export interface EventLoopDelayWindow {
    p50Seconds: number;
    p99Seconds: number;
    maxSeconds: number;
    samples: number;
    sumSeconds: number;
}

export interface EventLoopWindow {
    seconds: number;
    utilization: number;
    delay?: EventLoopDelayWindow;
}

export interface EventLoopTotals {
    activeSeconds: number;
    idleSeconds: number;
    delaySamples: number;
    delaySeconds: number;
}

// The part of an IntervalHistogram a window reads; values in nanoseconds.
export interface DelayHistogram {
    readonly count: number;
    readonly mean: number;
    readonly max: number;
    percentile(percentile: number): number;
}

export interface EventLoopWindowOptions {
    // The 1 ms delay timer costs 1-2% of a core, so it is opt-in.
    withDelay: boolean;
}

export function readDelayWindow(
    histogram: DelayHistogram
): EventLoopDelayWindow {
    if (histogram.count === 0) {
        return {
            p50Seconds: 0,
            p99Seconds: 0,
            maxSeconds: 0,
            samples: 0,
            sumSeconds: 0
        };
    }
    return {
        p50Seconds: histogram.percentile(50) / NS_PER_SECOND,
        p99Seconds: histogram.percentile(99) / NS_PER_SECOND,
        maxSeconds: histogram.max / NS_PER_SECOND,
        samples: histogram.count,
        sumSeconds: (histogram.count * histogram.mean) / NS_PER_SECOND
    };
}

export function readUtilizationWindow(
    delta: EventLoopUtilization
): Pick<EventLoopWindow, 'seconds' | 'utilization'> {
    return {
        seconds: (delta.active + delta.idle) / 1000,
        utilization: delta.utilization
    };
}

/** What ObservabilityEventLoopWindow offers its takers. */
export interface ObservabilityEventLoopWindowContract
    extends Pick<
        ObservabilityEventLoopWindow,
        | 'startEventLoopWindow'
        | 'stopEventLoopWindow'
        | 'takeEventLoopWindow'
        | 'eventLoopTotals'
    > {}

@Injectable()
export class ObservabilityEventLoopWindow
    implements ObservabilityEventLoopWindowContract
{
    private delayHistogram: IntervalHistogram | undefined;

    private windowStart: EventLoopUtilization | undefined;

    private delaySamplesTotal = 0;

    private delaySecondsTotal = 0;

    startEventLoopWindow(options: EventLoopWindowOptions): void {
        this.windowStart ??= performance.eventLoopUtilization();
        if (this.delayHistogram || !options.withDelay) return;
        this.delayHistogram = monitorEventLoopDelay({
            resolution: DELAY_RESOLUTION_MS
        });
        this.delayHistogram.enable();
    }

    stopEventLoopWindow(): void {
        this.delayHistogram?.disable();
        this.delayHistogram = undefined;
        this.windowStart = undefined;
    }

    // Reads and resets the window. Meant for one scraper; a second one would
    // split the windows between them. Node drops the first delay sample after a
    // reset, so the delay of the reading tick is lost; utilization still has it.
    takeEventLoopWindow(): EventLoopWindow | undefined {
        if (!this.windowStart) return undefined;
        const now = performance.eventLoopUtilization();
        const window: EventLoopWindow = readUtilizationWindow(
            performance.eventLoopUtilization(now, this.windowStart)
        );
        this.windowStart = now;
        if (this.delayHistogram) {
            window.delay = readDelayWindow(this.delayHistogram);
            this.delayHistogram.reset();
            this.delaySamplesTotal += window.delay.samples;
            this.delaySecondsTotal += window.delay.sumSeconds;
        }
        return window;
    }

    eventLoopTotals(): EventLoopTotals {
        const {active, idle} = performance.eventLoopUtilization();
        return {
            activeSeconds: active / 1000,
            idleSeconds: idle / 1000,
            delaySamples: this.delaySamplesTotal,
            delaySeconds: this.delaySecondsTotal
        };
    }
}
