import {Injectable} from '@nestjs/common';

import {
    newWindowPeak,
    noteWindowPeak,
    type WindowPeak
} from '../utils/observabilityDbWindowPeak.util';

import type {Counter} from 'prom-client';
import type {DbCallTiming} from '../../database/services/databaseDbCallTiming.service';
import type {DbCheckoutGateOccupancy} from '../../database/services/databasePostgresPriorityPool.service';

export interface GateSource {
    gateOccupancy(): DbCheckoutGateOccupancy;
}

function holdKey(timing: DbCallTiming): string {
    return `${timing.method}\n${timing.priority}\n${timing.path}`;
}

/** What ObservabilityDbPoolMetrics offers its takers. */
export interface ObservabilityDbPoolMetricsContract
    extends Pick<
        ObservabilityDbPoolMetrics,
        'watchGate' | 'gateEntries' | 'advance' | 'noteHold' | 'holdPeakEntries'
    > {}

/** Keeps what the pool gate metrics need between scrapes: watched gates, totals already reported and hold peaks. */
@Injectable()
export class ObservabilityDbPoolMetrics
    implements ObservabilityDbPoolMetricsContract
{
    private readonly gates = new Map<string, GateSource>();
    // Per counter, since two counters may share a label set.
    private readonly reportedTotals = new WeakMap<
        Counter<string>,
        Map<string, number>
    >();
    private readonly holdPeaks = new Map<string, WindowPeak>();

    watchGate(pool: string, gate: GateSource): void {
        this.gates.set(pool, gate);
    }

    gateEntries(): IterableIterator<[string, GateSource]> {
        return this.gates.entries();
    }

    // The gate keeps totals; a counter only moves forward by what is new.
    advance(
        counter: Counter<string>,
        labels: Record<string, string>,
        total: number
    ): void {
        let reported = this.reportedTotals.get(counter);
        if (!reported) {
            reported = new Map();
            this.reportedTotals.set(counter, reported);
        }
        const key = JSON.stringify(labels);
        const before = reported.get(key) ?? 0;
        if (total <= before) return;
        counter.inc(labels, total - before);
        reported.set(key, total);
    }

    noteHold(timing: DbCallTiming, holding: boolean): void {
        const key = holdKey(timing);
        const now = Date.now();
        let peak = this.holdPeaks.get(key);
        if (!peak) {
            peak = newWindowPeak(now);
            this.holdPeaks.set(key, peak);
        }
        noteWindowPeak(peak, peak.level + (holding ? 1 : -1), now);
    }

    holdPeakEntries(): IterableIterator<[string, WindowPeak]> {
        return this.holdPeaks.entries();
    }
}
