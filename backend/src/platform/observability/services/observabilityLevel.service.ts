import {Injectable} from '@nestjs/common';

import type {ObsLevel} from '../types/observabilityObsLevel.types';

/** What ObservabilityLevel offers its takers. */
export interface ObservabilityLevelContract
    extends Pick<ObservabilityLevel, 'get' | 'store'> {}

@Injectable()
export class ObservabilityLevel implements ObservabilityLevelContract {
    private current: ObsLevel = 0;

    get(): ObsLevel {
        return this.current;
    }

    store(level: ObsLevel): void {
        this.current = level;
    }
}
