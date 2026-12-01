import {Injectable} from '@nestjs/common';

import {
    counter,
    gauge,
    histogram
} from '../../../../../platform/observability/services/metrics';

import type {FireBatchObserver} from './fireBatchWriter';

// The alert fire writer: how many fires each transaction carries, how long it
// takes, how long fires wait for it, and how often a batch had to be split.

interface FireQueueSource {
    depth(): number;
    flushesInFlight(): number;
    onQueueChange(listener: () => void): void;
}

const batchRows = histogram({
    name: 'fm_alert_fire_batch_rows',
    help: 'Alert fires in one batch transaction attempt',
    buckets: [1, 2, 5, 10, 20, 50, 100, 200, 500]
});

const batchSeconds = histogram({
    name: 'fm_alert_fire_batch_flush_seconds',
    help: 'Time one alert fire batch transaction took, connection wait included',
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10]
});

const batches = counter({
    name: 'fm_alert_fire_batch_flushes_total',
    help: 'Alert fire batch transactions by outcome',
    labelNames: ['outcome'] as const
});

const splits = counter({
    name: 'fm_alert_fire_batch_split_retries_total',
    help: 'Failed alert fire batches retried as two halves'
});

const queueWait = histogram({
    name: 'fm_alert_fire_queue_wait_seconds',
    help: 'Time an alert fire waited in the writer queue before its batch started',
    buckets: [0.01, 0.05, 0.1, 0.2, 0.3, 0.5, 1, 2.5, 5, 10]
});

const queueDepth = gauge({
    name: 'fm_alert_fire_queue_depth',
    help: 'Alert fires waiting in the writer queue'
});

const flushesInFlight = gauge({
    name: 'fm_alert_fire_flushes_in_flight',
    help: 'Alert fire batch transactions running now'
});

export const alertFireMetrics: FireBatchObserver = {
    batchFinished(rows, seconds, outcome) {
        batchRows.observe(rows);
        batchSeconds.observe(seconds);
        batches.inc({outcome});
    },
    splitRetried() {
        splits.inc();
    },
    waited(seconds) {
        queueWait.observe(seconds);
    }
};

/** What AlertFireMetrics offers its takers. */
export interface AlertFireMetricsContract
    extends Pick<AlertFireMetrics, 'watchAlertFireQueue'> {}

/** Sets the fire writer queue gauges from the queue the alert engine watches. */
@Injectable()
export class AlertFireMetrics implements AlertFireMetricsContract {
    private watched: FireQueueSource | undefined;

    watchAlertFireQueue(source: FireQueueSource): void {
        this.watched = source;
        source.onQueueChange(() => {
            this.queueChanged();
        });
    }

    private queueChanged(): void {
        if (this.watched === undefined) return;
        queueDepth.set(this.watched.depth());
        flushesInFlight.set(this.watched.flushesInFlight());
    }
}
