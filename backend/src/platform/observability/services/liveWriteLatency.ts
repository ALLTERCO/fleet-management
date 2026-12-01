// Rolling time of live database writes; the EM history catch-up brakes on its p95.
import * as Observability from '../Observability';
import {percentile} from '../utils/util/percentile';
import {
    capSeriesSize,
    dropExpiredBefore,
    type TimestampedSample
} from '../utils/util/timeWindowSeries';

export type LiveWriteSource = 'status' | 'em';

// 30 s holds about 120 status writes at the 250 ms drain window and still reacts within a minute.
const WINDOW_MS = 30_000;
const MAX_SAMPLES = 2_000;
// From 40 samples on, one slow outlier is never the nearest-rank p95.
const MIN_SAMPLES = 40;

const samples: Record<LiveWriteSource, TimestampedSample[]> = {
    status: [],
    em: []
};

export function noteLiveWrite(
    source: LiveWriteSource,
    ms: number,
    nowMs = Date.now()
): void {
    Observability.incrementLabeledCounter('em_sync_live_writes_total', {
        source
    });
    const series = samples[source];
    series.push({ts: nowMs, value: ms});
    capSeriesSize(series, MAX_SAMPLES);
}

// Undefined while the window holds too few writes to judge.
export function liveWriteP95(
    source: LiveWriteSource,
    nowMs = Date.now()
): number | undefined {
    const series = samples[source];
    dropExpiredBefore(series, nowMs - WINDOW_MS);
    if (series.length < MIN_SAMPLES) return undefined;
    return percentile(
        series.map((s) => s.value),
        0.95
    );
}

export function resetLiveWriteLatency(): void {
    samples.status.length = 0;
    samples.em.length = 0;
}
