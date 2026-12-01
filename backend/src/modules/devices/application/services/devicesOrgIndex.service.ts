import {Injectable} from '@nestjs/common';

// The organization of each known device, by shellyID. The event distributor writes it; every reader goes through the slot.
/** What DeviceOrgIndex offers its takers. */
export interface DeviceOrgIndexContract
    extends Pick<DeviceOrgIndex, 'byShellyId' | 'get'> {}

@Injectable()
export class DeviceOrgIndex implements DeviceOrgIndexContract {
    readonly byShellyId = new Map<string, string>();

    get(shellyId: string): string | undefined {
        return this.byShellyId.get(shellyId);
    }
}
