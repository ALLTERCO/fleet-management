import {Injectable} from '@nestjs/common';

import {ObservabilityUnregisteredMetrics} from './observabilityUnregisteredMetrics.service';

/** What ObservabilityUnregisteredMetricsFactory offers its takers. */
export interface ObservabilityUnregisteredMetricsFactoryContract
    extends Pick<ObservabilityUnregisteredMetricsFactory, 'build'> {}

/** Builds the rejected-metric log; the slot calls it because callers run before Nest boots. */
@Injectable()
export class ObservabilityUnregisteredMetricsFactory
    implements ObservabilityUnregisteredMetricsFactoryContract
{
    static create(): ObservabilityUnregisteredMetrics {
        return new ObservabilityUnregisteredMetricsFactory().build();
    }

    build(): ObservabilityUnregisteredMetrics {
        return new ObservabilityUnregisteredMetrics();
    }
}
