import {PerformanceObserver} from 'node:perf_hooks';

import {Injectable} from '@nestjs/common';

export interface GcStats {
    totalPauseMs: number;
    pauseCount: number;
    maxPauseMs: number;
}

/** What ObservabilityGcStats offers its takers. */
export interface ObservabilityGcStatsContract
    extends Pick<ObservabilityGcStats, 'stats' | 'start' | 'stop'> {}

@Injectable()
export class ObservabilityGcStats implements ObservabilityGcStatsContract {
    private gcTotalPauseMs = 0;
    private gcPauseCount = 0;
    private gcMaxPauseMs = 0;
    private gcObserver: PerformanceObserver | undefined;

    stats(): GcStats {
        return {
            totalPauseMs: this.gcTotalPauseMs,
            pauseCount: this.gcPauseCount,
            maxPauseMs: this.gcMaxPauseMs
        };
    }

    start(): void {
        try {
            this.gcObserver = new PerformanceObserver((list) => {
                for (const entry of list.getEntries()) {
                    this.gcPauseCount++;
                    this.gcTotalPauseMs += entry.duration;
                    if (entry.duration > this.gcMaxPauseMs)
                        this.gcMaxPauseMs = entry.duration;
                }
            });
            this.gcObserver.observe({entryTypes: ['gc']});
        } catch {
            // GC observation unavailable in some environments
        }
    }

    stop(): void {
        if (this.gcObserver) {
            this.gcObserver.disconnect();
            this.gcObserver = undefined;
        }
        this.gcTotalPauseMs = 0;
        this.gcPauseCount = 0;
        this.gcMaxPauseMs = 0;
    }
}
