import {Injectable} from '@nestjs/common';

import type {Caller} from '@platform/rpc/Caller';

/** Who may reach the mobile namespace; the permission references ask it. */
@Injectable()
export class IntegrationsMobilePermission {
    public hasAuthenticatedUser(sender: Caller): boolean {
        return Boolean(sender.getUser()?.username);
    }
}
