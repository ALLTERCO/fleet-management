import {Injectable} from '@nestjs/common';

import {ObservabilityDbStats} from './observabilityDbStats.service';

/** What ObservabilityDbStatsFactory offers its takers. */
export interface ObservabilityDbStatsFactoryContract
    extends Pick<ObservabilityDbStatsFactory, 'build'> {}

/** Builds the database telemetry runner; the slot calls it because callers run before Nest boots. */
@Injectable()
export class ObservabilityDbStatsFactory
    implements ObservabilityDbStatsFactoryContract
{
    static create(): ObservabilityDbStats {
        return new ObservabilityDbStatsFactory().build();
    }

    build(): ObservabilityDbStats {
        return new ObservabilityDbStats();
    }
}
