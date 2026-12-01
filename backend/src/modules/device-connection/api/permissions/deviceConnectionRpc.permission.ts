import {IdentityAccessFacade} from '@modules/identity-access/public/facade/identityAccess.facade';
import {rpcPermission} from '@platform/rpc/utils/rpcCorePermissionRef.util';

/** Who may call each device-connection RPC method; the controllers name these, never retype them. */
export const DEVICE_CONNECTION_PERMISSION = {
    open: rpcPermission.open(),
    viewAuthz: rpcPermission.check(IdentityAccessFacade, 'canViewAuthz'),
    manageAuthz: rpcPermission.check(
        IdentityAccessFacade,
        'canManageOrganizationSettings'
    )
} as const;

/** The component name the device-ingress and discovery CRUD checks ask about. */
export const DEVICE_CONNECTION_CRUD_COMPONENT = {devices: 'devices'} as const;
