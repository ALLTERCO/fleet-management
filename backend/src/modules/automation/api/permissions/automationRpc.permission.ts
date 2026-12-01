import {IdentityAccessFacade} from '@modules/identity-access/public/facade/identityAccess.facade';
import {rpcPermission} from '@platform/rpc/utils/rpcCorePermissionRef.util';

/** Who may call each automation RPC method; the controllers name these, never retype them. */
export const AUTOMATION_PERMISSION = {
    open: rpcPermission.open(),
    authenticatedWrite: rpcPermission.check(
        IdentityAccessFacade,
        'canUseAuthenticatedWrite'
    ),
    readActions: rpcPermission.crud('actions', 'read'),
    updateActions: rpcPermission.crud('actions', 'update'),
    deleteActions: rpcPermission.crud('actions', 'delete'),
    readDevice: rpcPermission.crud('devices', 'read', 'shellyID'),
    updateDevice: rpcPermission.crud('devices', 'update', 'shellyID')
} as const;
