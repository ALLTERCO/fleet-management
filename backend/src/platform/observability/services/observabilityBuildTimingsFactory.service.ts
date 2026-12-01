import {Injectable} from '@nestjs/common';

import {ObservabilityBuildTimings} from './observabilityBuildTimings.service';

/** What ObservabilityBuildTimingsFactory offers its takers. */
export interface ObservabilityBuildTimingsFactoryContract
    extends Pick<ObservabilityBuildTimingsFactory, 'build'> {}

/** Builds the ObservabilityBuildTimings; the slot calls it because callers run before Nest boots. */
@Injectable()
export class ObservabilityBuildTimingsFactory
    implements ObservabilityBuildTimingsFactoryContract
{
    static create(): ObservabilityBuildTimings {
        return new ObservabilityBuildTimingsFactory().build();
    }

    build(): ObservabilityBuildTimings {
        return new ObservabilityBuildTimings();
    }
}
