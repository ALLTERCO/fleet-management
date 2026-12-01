import {Injectable} from '@nestjs/common';

import {ObservabilityTimings} from './observabilityTimings.service';

/** What ObservabilityTimingsFactory offers its takers. */
export interface ObservabilityTimingsFactoryContract
    extends Pick<ObservabilityTimingsFactory, 'build'> {}

/** Builds the ObservabilityTimings; the slot calls it because callers run before Nest boots. */
@Injectable()
export class ObservabilityTimingsFactory
    implements ObservabilityTimingsFactoryContract
{
    static create(): ObservabilityTimings {
        return new ObservabilityTimingsFactory().build();
    }

    build(): ObservabilityTimings {
        return new ObservabilityTimings();
    }
}
