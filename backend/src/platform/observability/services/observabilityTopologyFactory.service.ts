import {Injectable} from '@nestjs/common';

import {ObservabilityTopology} from './observabilityTopology.service';

/** What ObservabilityTopologyFactory offers its takers. */
export interface ObservabilityTopologyFactoryContract
    extends Pick<ObservabilityTopologyFactory, 'build'> {}

/** Builds the ObservabilityTopology; the slot calls it because callers run before Nest boots. */
@Injectable()
export class ObservabilityTopologyFactory
    implements ObservabilityTopologyFactoryContract
{
    static create(): ObservabilityTopology {
        return new ObservabilityTopologyFactory().build();
    }

    build(): ObservabilityTopology {
        return new ObservabilityTopology();
    }
}
