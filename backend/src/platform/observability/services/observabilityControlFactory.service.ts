import {Injectable} from '@nestjs/common';

import {ObservabilityControl} from './observabilityControl.service';

/** What ObservabilityControlFactory offers its takers. */
export interface ObservabilityControlFactoryContract
    extends Pick<ObservabilityControlFactory, 'build'> {}

/** Builds the control; the slot calls it because callers run before Nest boots. */
@Injectable()
export class ObservabilityControlFactory
    implements ObservabilityControlFactoryContract
{
    static create(): ObservabilityControl {
        return new ObservabilityControlFactory().build();
    }

    build(): ObservabilityControl {
        return new ObservabilityControl();
    }
}
