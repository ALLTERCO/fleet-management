import {Injectable} from '@nestjs/common';

import {ObservabilityLevel} from './observabilityLevel.service';

/** What ObservabilityLevelFactory offers its takers. */
export interface ObservabilityLevelFactoryContract
    extends Pick<ObservabilityLevelFactory, 'build'> {}

/** Builds the level holder; the slot calls it because readers run before Nest boots. */
@Injectable()
export class ObservabilityLevelFactory
    implements ObservabilityLevelFactoryContract
{
    static create(): ObservabilityLevel {
        return new ObservabilityLevelFactory().build();
    }

    build(): ObservabilityLevel {
        return new ObservabilityLevel();
    }
}
