import {Injectable} from '@nestjs/common';

import {ObservabilityTracing} from './observabilityTracing.service';

/** What ObservabilityTracingFactory offers its takers. */
export interface ObservabilityTracingFactoryContract
    extends Pick<ObservabilityTracingFactory, 'build'> {}

/** Builds the ObservabilityTracing; the slot calls it because callers run before Nest boots. */
@Injectable()
export class ObservabilityTracingFactory
    implements ObservabilityTracingFactoryContract
{
    static create(): ObservabilityTracing {
        return new ObservabilityTracingFactory().build();
    }

    build(): ObservabilityTracing {
        return new ObservabilityTracing();
    }
}
