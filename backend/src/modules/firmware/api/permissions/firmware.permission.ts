import {IdentityAccessFacade} from '@modules/identity-access/public/facade/identityAccess.facade';
import {Injectable} from '@nestjs/common';

import type {Caller} from '@platform/rpc/Caller';

/** The firmware RPC permission questions, asked through identity-access. */
@Injectable()
export class FirmwarePermission {
    public constructor(private readonly identityAccess: IdentityAccessFacade) {}

    public canReadFirmwareDevices(sender: Caller): boolean {
        return this.identityAccess.isComponentPermissionAllowed(
            this.identityAccess.canPerformComponentOperation(
                sender,
                'devices',
                'read'
            )
        );
    }

    public canUpdateFirmwareDevices(sender: Caller): boolean {
        return this.identityAccess.isComponentPermissionAllowed(
            this.identityAccess.canPerformComponentOperation(
                sender,
                'devices',
                'update'
            )
        );
    }

    public canExecuteFirmwareDevices(sender: Caller): boolean {
        return this.identityAccess.isComponentPermissionAllowed(
            this.identityAccess.canPerformComponentOperation(
                sender,
                'devices',
                'execute'
            )
        );
    }

    public async canExecuteEveryListedDevice(
        sender: Caller,
        params: unknown
    ): Promise<boolean> {
        const shellyIDs = (params as {shellyIDs?: unknown} | undefined)
            ?.shellyIDs;
        return await this.identityAccess.canExecuteEveryDevice(
            sender,
            Array.isArray(shellyIDs) ? shellyIDs : []
        );
    }
}
