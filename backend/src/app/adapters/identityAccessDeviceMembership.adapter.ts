import {Injectable} from '@nestjs/common';

import * as deviceOrgIndex from '../../modules/devices/application/services/ports/deviceOrgIndex.slot';
import {DeviceMembership} from '../../modules/identity-access/public/ports/identityAccess.deviceMembership.port';

/** identity-access's device membership port over the devices module's live index. */
@Injectable()
export class IdentityAccessDeviceMembershipAdapter extends DeviceMembership {
    public getDeviceOrg(shellyId: string): string | undefined {
        return deviceOrgIndex.getDeviceOrg(shellyId);
    }
}
