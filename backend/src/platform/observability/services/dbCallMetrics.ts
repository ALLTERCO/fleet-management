import {Injectable} from '@nestjs/common';

import {tuning} from '../../config/tuning';
import {noteDbCall} from '../../database/services/databaseDbCallCount.service';
import {
    DB_CALL_PHASES,
    type DbCallPath,
    type DbCallPhase,
    type DbCallTiming,
    dbCallPhases,
    newDbCallTiming
} from '../../database/services/databaseDbCallTiming.service';
import {currentDbWorkPriority} from '../../database/services/databaseDbWorkPriority.service';
import {getLogger} from '../../shared/services/logging/logger';
import {gauge, histogram} from './metrics';
import {getLevel} from './samplers';

import type {Gauge, Histogram} from 'prom-client';

const LABELS = ['method', 'priority', 'path'] as const;

const phaseSeconds = histogram({
    name: 'fm_db_call_phase_seconds',
    help: 'Database call time by phase: gate_wait, checkout_wait, query, resume_delay, result_handling, hold',
    labelNames: [...LABELS, 'phase'] as const,
    buckets: [
        0.0001, 0.0005, 0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5,
        1, 2.5, 5, 10
    ]
});

const inFlight = gauge({
    name: 'fm_db_calls_in_flight',
    help: 'Database calls started and not yet finished, by method',
    labelNames: LABELS
});

type CallLabel = (typeof LABELS)[number];

interface CallSeries {
    phases: Record<DbCallPhase, Histogram.Internal<CallLabel | 'phase'>>;
    inFlight: Gauge.Internal<CallLabel>;
}

const OVERFLOW_METHOD = 'other';

export function isDbCallDetailOn(): boolean {
    return tuning.observability.dbTimingDetail && getLevel() >= 2;
}

/** What DbCallMetrics offers its takers. */
export interface DbCallMetricsContract
    extends Pick<DbCallMetrics, 'startCall' | 'finishCall'> {}

@Injectable()
export class DbCallMetrics implements DbCallMetricsContract {
    private readonly logger = getLogger('observability');
    private readonly admittedMethods = new Set<string>();
    private readonly seriesByKey = new Map<string, CallSeries>();
    private capLogged = false;

    // Past the cap, new methods share one series instead of growing the scrape.
    private methodLabel(method: string): string {
        if (this.admittedMethods.has(method)) return method;
        if (
            this.admittedMethods.size <
            tuning.observability.labeledSeriesPerNameMax
        ) {
            this.admittedMethods.add(method);
            return method;
        }
        if (!this.capLogged) {
            this.capLogged = true;
            this.logger.warn(
                'fm_db_call_phase_seconds reached %d methods; new methods count as other',
                this.admittedMethods.size
            );
        }
        return OVERFLOW_METHOD;
    }

    private seriesFor(timing: DbCallTiming): CallSeries {
        const key = `${timing.method}\n${timing.priority}\n${timing.path}`;
        let series = this.seriesByKey.get(key);
        if (series) return series;
        const labels = {
            method: timing.method,
            priority: timing.priority,
            path: timing.path
        };
        const phase = (name: DbCallPhase) =>
            phaseSeconds.labels({...labels, phase: name});
        series = {
            phases: {
                gate_wait: phase('gate_wait'),
                checkout_wait: phase('checkout_wait'),
                query: phase('query'),
                resume_delay: phase('resume_delay'),
                result_handling: phase('result_handling'),
                hold: phase('hold')
            },
            inFlight: inFlight.labels(labels)
        };
        this.seriesByKey.set(key, series);
        return series;
    }

    startCall(method: string, path: DbCallPath): DbCallTiming {
        const timing = newDbCallTiming({
            method: this.methodLabel(method),
            priority: currentDbWorkPriority(),
            path
        });
        this.seriesFor(timing).inFlight.inc();
        return timing;
    }

    finishCall(timing: DbCallTiming): void {
        const series = this.seriesFor(timing);
        series.inFlight.dec();
        const phases = dbCallPhases(timing, performance.now());
        for (const phase of DB_CALL_PHASES) {
            const ms = phases[phase];
            if (ms !== undefined)
                series.phases[phase].observe(Math.max(0, ms) / 1000);
        }
    }
}

/** What DbCallMetricsFactory offers its takers. */
export interface DbCallMetricsFactoryContract
    extends Pick<DbCallMetricsFactory, 'build'> {}

/** Builds the call metrics; the holder calls it because callers run before Nest boots. */
@Injectable()
export class DbCallMetricsFactory implements DbCallMetricsFactoryContract {
    static create(): DbCallMetrics {
        return new DbCallMetricsFactory().build();
    }

    build(): DbCallMetrics {
        return new DbCallMetrics();
    }
}

// Created on first use so callers before boot and tests still work.
const holder: {instance?: DbCallMetrics} = {};

/** The db call metrics, created on first use. */
export function readyDbCallMetrics(): DbCallMetrics {
    holder.instance ??= DbCallMetricsFactory.create();
    return holder.instance;
}

export function startDbCall(method: string, path: DbCallPath): DbCallTiming {
    return readyDbCallMetrics().startCall(method, path);
}

export function finishDbCall(timing: DbCallTiming): void {
    readyDbCallMetrics().finishCall(timing);
}

export interface DbCallSpec {
    path: DbCallPath;
    // Called only when timing is on, before the first await.
    method: () => string;
}

// Off: the plain call. On: the same call, timed by phase.
export function timeDbCall<T>(
    spec: DbCallSpec,
    send: (timing: DbCallTiming | undefined) => Promise<T>
): Promise<T> {
    noteDbCall();
    if (!isDbCallDetailOn()) return send(undefined);
    return sendTimed(startDbCall(spec.method(), spec.path), send);
}

async function sendTimed<T>(
    timing: DbCallTiming,
    send: (timing: DbCallTiming) => Promise<T>
): Promise<T> {
    try {
        return await send(timing);
    } finally {
        finishDbCall(timing);
    }
}
