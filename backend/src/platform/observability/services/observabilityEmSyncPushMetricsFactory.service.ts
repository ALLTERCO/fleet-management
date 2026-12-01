import {Injectable} from '@nestjs/common';

import {ObservabilityEmSyncPushMetrics} from './observabilityEmSyncPushMetrics.service';

/** What ObservabilityEmSyncPushMetricsFactory offers its takers. */
export interface ObservabilityEmSyncPushMetricsFactoryContract
    extends Pick<ObservabilityEmSyncPushMetricsFactory, 'build'> {}

/** Builds the ObservabilityEmSyncPushMetrics; the slot calls it because callers run before Nest boots. */
@Injectable()
export class ObservabilityEmSyncPushMetricsFactory
    implements ObservabilityEmSyncPushMetricsFactoryContract
{
    static create(): ObservabilityEmSyncPushMetrics {
        return new ObservabilityEmSyncPushMetricsFactory().build();
    }

    build(): ObservabilityEmSyncPushMetrics {
        return new ObservabilityEmSyncPushMetrics();
    }
}
