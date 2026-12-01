import {Injectable} from '@nestjs/common';

import {getLogger} from '../../shared/services/logging/logger';

export type InternalMetricKind =
    | 'counter'
    | 'gauge'
    | 'labeled_counter'
    | 'labeled_gauge';

const MAX_NOTED_UNREGISTERED_METRICS = 100;

/** What ObservabilityUnregisteredMetrics offers its takers. */
export interface ObservabilityUnregisteredMetricsContract
    extends Pick<ObservabilityUnregisteredMetrics, 'note'> {}

/** Logs each rejected metric name once, up to a cap. */
@Injectable()
export class ObservabilityUnregisteredMetrics
    implements ObservabilityUnregisteredMetricsContract
{
    private readonly logger = getLogger('observability');
    private readonly seen = new Set<string>();

    note(kind: InternalMetricKind, name: string): void {
        const key = `${kind}:${name}`;
        if (this.seen.has(key)) return;
        if (this.seen.size >= MAX_NOTED_UNREGISTERED_METRICS) {
            return;
        }
        this.seen.add(key);
        this.logger.error(
            'Rejected unregistered observability metric kind=%s name=%s',
            kind,
            name
        );
    }
}
