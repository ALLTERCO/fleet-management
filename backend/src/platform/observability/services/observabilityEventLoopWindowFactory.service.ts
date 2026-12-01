import {Injectable} from '@nestjs/common';

import {ObservabilityEventLoopWindow} from './observabilityEventLoopWindow.service';

/** What ObservabilityEventLoopWindowFactory offers its takers. */
export interface ObservabilityEventLoopWindowFactoryContract
    extends Pick<ObservabilityEventLoopWindowFactory, 'build'> {}

/** Builds the ObservabilityEventLoopWindow; the slot calls it because callers run before Nest boots. */
@Injectable()
export class ObservabilityEventLoopWindowFactory
    implements ObservabilityEventLoopWindowFactoryContract
{
    static create(): ObservabilityEventLoopWindow {
        return new ObservabilityEventLoopWindowFactory().build();
    }

    build(): ObservabilityEventLoopWindow {
        return new ObservabilityEventLoopWindow();
    }
}
