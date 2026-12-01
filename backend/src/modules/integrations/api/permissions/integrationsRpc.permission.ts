import {IdentityAccessFacade} from '@modules/identity-access/public/facade/identityAccess.facade';
import {rpcPermission} from '@platform/rpc/utils/rpcCorePermissionRef.util';

import {IntegrationsMobilePermission} from './integrationsMobile.permission';

/** Who may call each integrations RPC method; the controllers name these, never retype them. */
export const INTEGRATIONS_PERMISSION = {
    open: rpcPermission.open(),
    authenticatedUser: rpcPermission.check(
        IntegrationsMobilePermission,
        'hasAuthenticatedUser'
    ),
    authenticatedRead: rpcPermission.check(
        IdentityAccessFacade,
        'canUseAuthenticatedRead'
    ),
    platformAdmin: rpcPermission.check(
        IdentityAccessFacade,
        'canUsePlatformAdmin'
    ),
    readConfigurations: rpcPermission.crud('configurations', 'read'),
    createConfigurations: rpcPermission.crud('configurations', 'create'),
    // An IR library entry is not a configuration profile: no scope selector names it.
    updateConfigurationsComponent: rpcPermission.crudComponent(
        'configurations',
        'update'
    ),
    deleteConfigurationsComponent: rpcPermission.crudComponent(
        'configurations',
        'delete'
    ),
    executeDevice: rpcPermission.crud('devices', 'execute', 'shellyID')
} as const;
