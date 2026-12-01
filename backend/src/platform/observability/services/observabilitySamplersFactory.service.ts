import {Injectable} from '@nestjs/common';

import {ObservabilityDiskUsage} from './observabilityDiskUsage.service';
import {ObservabilityGcStats} from './observabilityGcStats.service';
import {ObservabilityInitDurations} from './observabilityInitDurations.service';
import {ObservabilitySamplers} from './observabilitySamplers.service';

/** What ObservabilitySamplersFactory offers its takers. */
export interface ObservabilitySamplersFactoryContract
    extends Pick<ObservabilitySamplersFactory, 'build'> {}

/** Builds the samplers with their parts; the slot calls it because callers run before Nest boots. */
@Injectable()
export class ObservabilitySamplersFactory
    implements ObservabilitySamplersFactoryContract
{
    static create(): ObservabilitySamplers {
        return new ObservabilitySamplersFactory().build();
    }

    build(): ObservabilitySamplers {
        return new ObservabilitySamplers(
            new ObservabilityDiskUsage(),
            new ObservabilityInitDurations(),
            new ObservabilityGcStats()
        );
    }
}
