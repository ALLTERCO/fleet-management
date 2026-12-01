import {Injectable} from '@nestjs/common';

import {ObservabilityEventLog} from './observabilityEventLog.service';

/** What ObservabilityEventLogFactory offers its takers. */
export interface ObservabilityEventLogFactoryContract
    extends Pick<ObservabilityEventLogFactory, 'build'> {}

/** Builds the ObservabilityEventLog; the slot calls it because callers run before Nest boots. */
@Injectable()
export class ObservabilityEventLogFactory
    implements ObservabilityEventLogFactoryContract
{
    static create(): ObservabilityEventLog {
        return new ObservabilityEventLogFactory().build();
    }

    build(): ObservabilityEventLog {
        return new ObservabilityEventLog();
    }
}
