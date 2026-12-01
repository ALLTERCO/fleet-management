// Monitoring for device builds (the probe + compose that runs after a device
// is admitted). Counts every build, and catches the slow ones — the device
// that shows up late in the tab after an accept — with the per-stage breakdown
// that names which probe step was slow.

import {Injectable} from '@nestjs/common';

import {tuning} from '../../config/tuning';
import {IntervalSampler} from '../../shared/services/intervalSampler';
import {getLogger} from '../../shared/services/logging/logger';
import {
    formatStageTimings,
    type StageTiming
} from '../../shared/services/stageTimer';
import {pushRing} from '../utils/util/ringBuffer';
import {incrementCounter} from './counters';
import {histogram} from './metrics';
import {getLevel} from './samplers';
import {type WindowQuery, windowedTopN} from './windowedTopN';

const buildDuration = histogram({
    name: 'fm_device_build_duration_seconds',
    help: 'Device gather and assembly wall duration in seconds by stage',
    labelNames: ['stage'] as const,
    buckets: [
        0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30
    ]
});

export interface SlowBuildEntry {
    shellyID: string;
    totalMs: number;
    componentPages: number;
    stages: StageTiming[];
    ts: number;
}

export interface BuildTiming {
    shellyID: string;
    totalMs: number;
    componentPages: number;
    stages: readonly StageTiming[];
}

export interface SlowBuildStats {
    slowBuilds: number;
    slowestBuildMs: number;
}

function isSlow(totalMs: number): boolean {
    return totalMs > tuning.device.buildSlowLogMs;
}

/** What ObservabilityBuildTimings offers its takers. */
export interface ObservabilityBuildTimingsContract
    extends Pick<
        ObservabilityBuildTimings,
        | 'recordBuildTiming'
        | 'getSlowBuilds'
        | 'querySlowBuilds'
        | 'getSlowBuildStats'
        | 'resetSlowBuilds'
    > {}

@Injectable()
export class ObservabilityBuildTimings
    implements ObservabilityBuildTimingsContract
{
    private readonly logger = getLogger('device-build');

    private readonly slowLog = new IntervalSampler(
        () => tuning.device.buildSlowLogIntervalMs
    );

    private readonly slowBuilds: SlowBuildEntry[] = [];

    // Counting is a gated Map increment — safe even when 2k devices build at once.
    // Slow ones land in a bounded ring and a rate-limited log.
    recordBuildTiming(build: BuildTiming): void {
        incrementCounter('device_builds_total');
        this.recordBuildDuration(build);
        if (!isSlow(build.totalMs)) return;
        incrementCounter('device_builds_slow');
        this.logSlowBuild(build);
        if (getLevel() < 2) return;
        pushRing(
            this.slowBuilds,
            {
                shellyID: build.shellyID,
                totalMs: build.totalMs,
                componentPages: build.componentPages,
                stages: [...build.stages],
                ts: Date.now()
            },
            tuning.observability.initDurationRingSize
        );
    }

    private recordBuildDuration(build: BuildTiming): void {
        if (getLevel() < 2) return;
        buildDuration.observe({stage: 'total'}, build.totalMs / 1000);
        for (const stage of build.stages) {
            buildDuration.observe({stage: stage.name}, stage.ms / 1000);
        }
    }

    // At most one line per interval; the count carries how many it stands for.
    private logSlowBuild(build: BuildTiming): void {
        const count = this.slowLog.sample();
        if (count === null) return;
        this.logger.info(
            'slow device build id=%s total=%dms %s pages=%d (x%d this window)',
            build.shellyID,
            build.totalMs,
            formatStageTimings(build.stages),
            build.componentPages,
            count
        );
    }

    getSlowBuilds(): SlowBuildEntry[] {
        return [...this.slowBuilds];
    }

    // Slowest-first within the window, for the in-app Slow Operations view.
    querySlowBuilds(query: WindowQuery): SlowBuildEntry[] {
        return windowedTopN(this.slowBuilds, query, (b) => b.totalMs);
    }

    // Compact summary for the in-app monitor: how many slow builds are held and
    // the worst one's duration.
    getSlowBuildStats(): SlowBuildStats {
        let slowestBuildMs = 0;
        for (const b of this.slowBuilds) {
            if (b.totalMs > slowestBuildMs) slowestBuildMs = b.totalMs;
        }
        return {slowBuilds: this.slowBuilds.length, slowestBuildMs};
    }

    resetSlowBuilds(): void {
        this.slowBuilds.length = 0;
    }
}
