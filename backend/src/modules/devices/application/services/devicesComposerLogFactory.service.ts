import {Injectable} from '@nestjs/common';

import {DevicesComposerLog} from './devicesComposerLog.service';

/** What DevicesComposerLogFactory offers its takers. */
export interface DevicesComposerLogFactoryContract
    extends Pick<DevicesComposerLogFactory, 'build'> {}

/** Builds the composer log; the slot calls it because callers run before Nest boots. */
@Injectable()
export class DevicesComposerLogFactory
    implements DevicesComposerLogFactoryContract
{
    static create(): DevicesComposerLog {
        return new DevicesComposerLogFactory().build();
    }

    build(): DevicesComposerLog {
        return new DevicesComposerLog();
    }
}
