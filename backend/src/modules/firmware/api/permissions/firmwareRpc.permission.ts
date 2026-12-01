import {IdentityAccessFacade} from '@modules/identity-access/public/facade/identityAccess.facade';
import {rpcPermission} from '@platform/rpc/utils/rpcCorePermissionRef.util';

import {FirmwarePermission} from './firmware.permission';

/** Who may call each firmware and OTA RPC method; the controllers name these, never retype them. */
export const FIRMWARE_PERMISSION = {
    open: rpcPermission.open(),
    deviceRead: rpcPermission.crud('devices', 'read', 'shellyID'),
    deviceUpdate: rpcPermission.crud('devices', 'update', 'shellyID'),
    deviceExecute: rpcPermission.crud('devices', 'execute', 'shellyID'),
    readDevices: rpcPermission.check(
        FirmwarePermission,
        'canReadFirmwareDevices'
    ),
    updateDevices: rpcPermission.check(
        FirmwarePermission,
        'canUpdateFirmwareDevices'
    ),
    executeDevices: rpcPermission.check(
        FirmwarePermission,
        'canExecuteFirmwareDevices'
    ),
    executeEveryListedDevice: rpcPermission.check(
        FirmwarePermission,
        'canExecuteEveryListedDevice'
    ),
    crossOrganizations: rpcPermission.check(
        IdentityAccessFacade,
        'canCrossOrganizationBoundary'
    )
} as const;
