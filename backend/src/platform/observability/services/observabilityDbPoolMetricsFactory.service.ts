import {Injectable} from '@nestjs/common';

import {ObservabilityDbPoolMetrics} from './observabilityDbPoolMetrics.service';

/** What ObservabilityDbPoolMetricsFactory offers its takers. */
export interface ObservabilityDbPoolMetricsFactoryContract
    extends Pick<ObservabilityDbPoolMetricsFactory, 'build'> {}

/** Builds the pool metrics keeper; the slot calls it because callers run before Nest boots. */
@Injectable()
export class ObservabilityDbPoolMetricsFactory
    implements ObservabilityDbPoolMetricsFactoryContract
{
    static create(): ObservabilityDbPoolMetrics {
        return new ObservabilityDbPoolMetricsFactory().build();
    }

    build(): ObservabilityDbPoolMetrics {
        return new ObservabilityDbPoolMetrics();
    }
}
