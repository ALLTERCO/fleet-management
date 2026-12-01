import {rpcPermission} from '@platform/rpc/utils/rpcCorePermissionRef.util';

/** Who may call each energy RPC method; the controllers name these, never retype them. */
export const ENERGY_PERMISSION = {
    open: rpcPermission.open(),
    readReports: rpcPermission.crud('reports', 'read'),
    updateReports: rpcPermission.crud('reports', 'update'),
    readReportsComponent: rpcPermission.crudComponent('reports', 'read'),
    createReportsComponent: rpcPermission.crudComponent('reports', 'create'),
    updateReportsComponent: rpcPermission.crudComponent('reports', 'update'),
    deleteReportsComponent: rpcPermission.crudComponent('reports', 'delete')
} as const;
