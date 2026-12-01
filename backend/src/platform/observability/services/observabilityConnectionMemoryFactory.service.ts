import {Injectable} from '@nestjs/common';

import {ObservabilityConnectionMemory} from './observabilityConnectionMemory.service';

/** What ObservabilityConnectionMemoryFactory offers its takers. */
export interface ObservabilityConnectionMemoryFactoryContract
    extends Pick<ObservabilityConnectionMemoryFactory, 'build'> {}

/** Builds the ObservabilityConnectionMemory; the slot calls it because callers run before Nest boots. */
@Injectable()
export class ObservabilityConnectionMemoryFactory
    implements ObservabilityConnectionMemoryFactoryContract
{
    static create(): ObservabilityConnectionMemory {
        return new ObservabilityConnectionMemoryFactory().build();
    }

    build(): ObservabilityConnectionMemory {
        return new ObservabilityConnectionMemory();
    }
}
