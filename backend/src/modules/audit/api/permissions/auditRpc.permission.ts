import {rpcPermission} from '@platform/rpc/utils/rpcCorePermissionRef.util';

import {AuditPermission} from './audit.permission';

/** Who may call each audit and authz_audit RPC method; the controllers name these, never retype them. */
export const AUDIT_PERMISSION = {
    open: rpcPermission.open(),
    viewAuditLog: rpcPermission.check(AuditPermission, 'canViewAuditLog')
} as const;
