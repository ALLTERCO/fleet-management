import {rpcPermission} from '@platform/rpc/utils/rpcCorePermissionRef.util';

import {OrganizationPermission} from './organization.permission';

/** Who may call each branding, job and organization RPC method; the controllers name these, never retype them. */
export const ORGANIZATION_PERMISSION = {
    open: rpcPermission.open(),
    readSettings: rpcPermission.check(
        OrganizationPermission,
        'canReadSettings'
    ),
    manageSettings: rpcPermission.check(
        OrganizationPermission,
        'canManageSettings'
    ),
    viewJobs: rpcPermission.check(OrganizationPermission, 'canViewJobs'),
    updateOrganizations: rpcPermission.crud('organizations', 'update')
} as const;
