import {Injectable} from '@nestjs/common';

import {ObservabilityBrowserResources} from './observabilityBrowserResources.service';

/** What ObservabilityBrowserResourcesFactory offers its takers. */
export interface ObservabilityBrowserResourcesFactoryContract
    extends Pick<ObservabilityBrowserResourcesFactory, 'build'> {}

/** Builds the browser resources store; the slot calls it because callers run before Nest boots. */
@Injectable()
export class ObservabilityBrowserResourcesFactory
    implements ObservabilityBrowserResourcesFactoryContract
{
    static create(): ObservabilityBrowserResources {
        return new ObservabilityBrowserResourcesFactory().build();
    }

    build(): ObservabilityBrowserResources {
        return new ObservabilityBrowserResources();
    }
}
