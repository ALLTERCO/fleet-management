import {Injectable} from '@nestjs/common';

import {AccessChangeWatch} from '../../modules/device-connection/application/utils/WaitingRoom/accessChangeWatch';

import type {DevicesAccessWatch} from '../../modules/devices/public/ports/devices.accessWatch.port';
import type {DevicesAccessChangeWatch} from '../../modules/devices/public/types/devices.accessWatch.types';

/** devices' access watch port over device-connection's watch registry. */
@Injectable()
export class DevicesConnectionAccessWatchAdapter implements DevicesAccessWatch {
    public constructor(private readonly accessChangeWatch: AccessChangeWatch) {}

    // Returns the registered object itself: a copy would miss a concurrent deny.
    public watchAccessChange(externalId: string): DevicesAccessChangeWatch {
        return this.accessChangeWatch.watchAccessChange(externalId);
    }

    public endAccessChangeWatch(watch: DevicesAccessChangeWatch): void {
        this.accessChangeWatch.endAccessChangeWatch(watch);
    }
}
