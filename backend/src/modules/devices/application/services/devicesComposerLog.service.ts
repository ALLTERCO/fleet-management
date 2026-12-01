import {Injectable} from '@nestjs/common';

import {getLogger} from '../../../../platform/shared/services/logging/logger';

/** What DevicesComposerLog offers its takers. */
export interface DevicesComposerLogContract
    extends Pick<DevicesComposerLog, 'logger'> {}

/** The logger the entity composer writes to. */
@Injectable()
export class DevicesComposerLog implements DevicesComposerLogContract {
    readonly logger = getLogger('ShellyComponents');
}
