import {IdentityAccessFacade} from '@modules/identity-access/public/facade/identityAccess.facade';
import {rpcPermission} from '@platform/rpc/utils/rpcCorePermissionRef.util';

import {PlacesDashboardsFileTransferPermission} from './placesDashboardsFileTransfer.permission';

/** Who may call each places-dashboards RPC method; the controllers name these, never retype them. */
export const PLACES_DASHBOARDS_PERMISSION = {
    open: rpcPermission.open(),
    authenticatedRead: rpcPermission.check(
        IdentityAccessFacade,
        'canUseAuthenticatedRead'
    ),
    authenticatedWrite: rpcPermission.check(
        IdentityAccessFacade,
        'canUseAuthenticatedWrite'
    ),
    beginTransfer: rpcPermission.check(
        PlacesDashboardsFileTransferPermission,
        'canBegin'
    ),
    readTransfer: rpcPermission.check(
        PlacesDashboardsFileTransferPermission,
        'canRead'
    ),
    finalizeTransfer: rpcPermission.check(
        PlacesDashboardsFileTransferPermission,
        'canFinalize'
    ),
    viewSharedMedia: rpcPermission.check(
        IdentityAccessFacade,
        'canViewSharedMediaAssets'
    ),
    manageSharedMedia: rpcPermission.check(
        IdentityAccessFacade,
        'canManageSharedMediaAssets'
    ),
    crossOrganization: rpcPermission.check(
        IdentityAccessFacade,
        'canCrossOrganizationBoundary'
    ),
    readDevice: rpcPermission.crud('devices', 'read', 'shellyID'),
    executeDevice: rpcPermission.crud('devices', 'execute', 'shellyID'),
    updateDevice: rpcPermission.crud('devices', 'update', 'shellyID'),
    tenantAdmin: rpcPermission.check(IdentityAccessFacade, 'canUseTenantAdmin'),
    readDashboards: rpcPermission.crud('dashboards', 'read'),
    updateDevices: rpcPermission.crud('devices', 'update'),
    readDevices: rpcPermission.crud('devices', 'read'),
    updateDevicesComponent: rpcPermission.crudComponent('devices', 'update'),
    readDevicesComponent: rpcPermission.crudComponent('devices', 'read'),
    deleteDevicesComponent: rpcPermission.crudComponent('devices', 'delete'),
    readDashboardsByDashboardId: rpcPermission.crud(
        'dashboards',
        'read',
        'dashboardId'
    ),
    updateDashboardsByDashboardId: rpcPermission.crud(
        'dashboards',
        'update',
        'dashboardId'
    ),
    createDashboards: rpcPermission.crud('dashboards', 'create'),
    updateDashboardsById: rpcPermission.crud('dashboards', 'update', 'id'),
    deleteDashboardsById: rpcPermission.crud('dashboards', 'delete', 'id'),
    updateDashboardsByDashboard: rpcPermission.crud(
        'dashboards',
        'update',
        'dashboard'
    ),
    updateDashboards: rpcPermission.crud('dashboards', 'update'),
    deleteDashboards: rpcPermission.crud('dashboards', 'delete'),
    createDashboardsByDashboardId: rpcPermission.crud(
        'dashboards',
        'create',
        'dashboardId'
    ),
    readDashboardsById: rpcPermission.crud('dashboards', 'read', 'id'),
    updateLocationsByLocationId: rpcPermission.crud(
        'locations',
        'update',
        'locationId'
    ),
    createLocations: rpcPermission.crud('locations', 'create'),
    updateLocationsById: rpcPermission.crud('locations', 'update', 'id'),
    deleteLocationsById: rpcPermission.crud('locations', 'delete', 'id'),
    readLocationsById: rpcPermission.crud('locations', 'read', 'id'),
    readLocations: rpcPermission.crud('locations', 'read'),
    updateLocations: rpcPermission.crud('locations', 'update')
} as const;
