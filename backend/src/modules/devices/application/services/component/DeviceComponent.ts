import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../../platform/config';
import * as PostgresProvider from '../../../../../platform/database/PostgresProvider';
import {withPostgresTransaction} from '../../../../../platform/database/services/databasePostgresTxEntry.service';
import {incrementCounter} from '../../../../../platform/observability/Observability';
import {publishDevice} from '../../../../../platform/redis/services/redisDeviceSignals.service';
import Component from '../../../../../platform/rpc/component/Component';
import * as Commander from '../../../../../platform/rpc/services/Commander';
import {translatePgError} from '../../../../../platform/rpc/types/dbErrors';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {assertFirmwareMethodAllowed} from '../../../../../platform/rpc/utils/firmwareMethodGuard';
import {buildListResponse} from '../../../../../platform/rpc/utils/listResponse';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {fireAndForget} from '../../../../../platform/shared/services/fireAndForget';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {
    DEVICE_CALL_MANY_PARAMS_SCHEMA,
    DEVICE_DESCRIBE,
    DEVICE_GET_SETUP_PARAMS_SCHEMA,
    DEVICE_LIST_MAX_LIMIT,
    DEVICE_LIST_PARAMS_SCHEMA,
    DEVICE_NO_PARAMS_SCHEMA,
    DEVICE_RELATIONSHIPS_GET_PARAMS_SCHEMA,
    DEVICE_RELATIONSHIPS_QUERY_PARAMS_SCHEMA,
    DEVICE_SET_IMAGE_PARAMS_SCHEMA,
    DEVICE_TOPOLOGY_PARAMS_SCHEMA,
    type DeviceCallManyParams,
    type DeviceGetEmLiveDebugResult,
    type DeviceGetSetupParams,
    type DeviceListParams,
    type DeviceRelationshipsGetParams,
    type DeviceRelationshipsQueryParams,
    type DeviceSetEmLiveDebugResult,
    type DeviceSetImageParams,
    type DeviceSetImageResult,
    type DeviceTimeRangeParams,
    type DeviceTopologyParams
} from '../../../../../types/api/device';
import {
    DeviceCallParamsSchemaDto,
    DeviceCheckReplacementParamsSchemaDto,
    DeviceGetEmLiveDebugParamsSchemaDto,
    DeviceGetStatusHistoryParamsSchemaDto,
    DeviceGetStatusTimelineParamsSchemaDto,
    DeviceNoParamsSchemaDto,
    DeviceReplaceHardwareParamsSchemaDto,
    DeviceSetEmLiveDebugParamsSchemaDto,
    DeviceSetJournalDebugParamsSchemaDto,
    DeviceShellyOnlyParamsSchemaDto,
    DeviceValidateConfigurationParamsSchemaDto
} from '../../../../../types/api/device.params.dto';
import {DeviceKindSetParamsSchemaDto} from '../../../../../types/api/deviceKind.params.dto';
import {methodToCrudOperation} from '../../../../../types/api/permissions';
import {AuditFacade} from '../../../../audit/public/facade/audit.facade';
import {IdentityAccessFacade} from '../../../../identity-access/public/facade/identityAccess.facade';
import {IdentityAccessPermissionsFacade} from '../../../../identity-access/public/facade/identityAccess.permissions.facade';
import {
    getDeviceCostCenter,
    getDeviceKind,
    listDeviceKinds,
    setDeviceKind
} from '../../../adapters/repositories/device/deviceKindRepository';
import {
    type DeviceDecoration,
    decorationConflict,
    getDeviceDecoration,
    listDeviceKindsAndDecorations,
    setDeviceDecoration
} from '../../../adapters/repositories/device/imageOverrideRepository';
import {
    hideExtractedSourceComponents,
    hideSourceEntities
} from '../../utils/component/deviceListSourceVisibility';
import {CONFIGURATION_CATALOG} from '../../utils/configurationCatalog';
import {redactDeviceResponseSecrets} from '../../utils/device/deviceResponseRedaction';
import {
    buildDeviceTopology,
    type DeviceSnapshot
} from '../../utils/deviceTopology';
import {statusFieldQuery} from '../../utils/shelly.dataTypes';
import {demoteAllChildrenOfGateway} from '../bluChildReconcile';
import {ConfigurationProfilesService} from '../configurationProfiles';
import {validateConfiguration} from '../configurationValidation';
import * as DeviceCollector from '../DeviceCollector';
import {loadSavedDevices} from '../device/deviceLoad';
import {readDeviceMemberships} from '../device/deviceMembershipCache';
import {assertDeviceKindAllowed} from '../deviceKindValidator';
import {checkReplacement, replaceHardware} from '../deviceReplacement';
import * as EventDistributor from '../EventDistributor';
import {
    readEmLiveDebug,
    setEmLiveDebug,
    setJournalDebug
} from '../ports/debugToggles.slot';
import {
    denyDevice,
    emitResolvedAlerts,
    excludeRetired,
    isDeleted,
    markDeleted,
    markRestored,
    markRetired,
    resolveOpenAlertsForDeletedDevice
} from '../ports/deviceLifecycle.slot';
import {readyDeviceListCache} from '../ports/deviceListCache.slot';
import {
    applyExtractedSourceHealth,
    bluetoothDeviceToFullJSON,
    bluetoothDeviceToListJSON,
    bluetoothEntryPresence,
    bluetoothEntryToListJSON,
    bluetoothPrimaryGatewaySnapshot,
    buildVirtualDeviceReadModels,
    createDeviceCollectorSnapshotFetcher,
    enrichBluetoothDeviceWithGatewayStatus,
    extractedSourceHostExternalId,
    filterReadableVirtualDeviceIds,
    getBluetoothDevice,
    getVirtualDevice,
    listBluetoothSourceKeysByGateway,
    listExtractedSourceKeysByHost,
    listVirtualDevices,
    mergeReadModelIntoRow,
    projectBluetoothComponentStatus,
    requireVirtualDeviceSourceReads,
    serializeVirtualDeviceEntry as serializeVirtualDeviceRow,
    virtualDeviceToFullJSON,
    virtualDeviceToListJSON
} from '../ports/deviceListSource.slot';
import {
    assertAssetBelongsToOrg,
    getDeviceRelationships,
    queryDeviceRelationships
} from '../ports/requestChecks.slot';
import {
    energyOfStatusField,
    readStatusFieldEnergyChart,
    readStatusFieldEnergyTimeline,
    type StatusFieldEnergy
} from '../statusFieldEnergy';
import {
    assertKnownDeviceFilters,
    type DeviceFilterMemberships,
    deviceMatchesFilters,
    filtersNeedKinds,
    filtersNeedMemberships,
    NO_FILTER_MEMBERSHIPS
} from './deviceFilters';
import {
    applyFilters,
    type DeviceListPosition,
    isNonEmptyFilters,
    orderDeviceList,
    pageDeviceList,
    parseIncludeSet,
    physicalFilterView
} from './deviceListHelpers';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {ShellyDeviceExternal} from '../../../../../platform/rpc/types';
import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';
import type {
    BluetoothDeviceDto,
    VirtualDeviceDto
} from '../../../../../types/api/virtualdevice';
import type {DevicesRelationshipPermissions} from '../../../public/types/devices.requestChecks.types';
import type {DevicesVirtualDeviceReadModel} from '../../../public/types/devices.virtualDeviceList.types';
import type AbstractDevice from '../AbstractDevice';

// Frames per Device.GetEmLiveDebug page when the caller names no limit.
const EM_LIVE_DEBUG_PAGE_DEFAULT = 1000;

const REDIRECT_METHODS = [
    'getpending',
    'getdenied',
    'acceptpending',
    'rejectpending',
    'acceptpendingbyid',
    'acceptpendingbyexternalid'
];

function serializedByteLength(value: unknown): number {
    return Buffer.byteLength(JSON.stringify(value ?? {}), 'utf8');
}

interface DeviceMemberships {
    groupIds: number[];
    locationId: number | null;
    tagIds: number[];
}

const NO_MEMBERSHIPS: DeviceMemberships = {
    groupIds: [],
    locationId: null,
    tagIds: []
};

/** shellyID → memberships index. Single SQL round-trip; empty map when
 *  the caller isn't org-scoped (unauthenticated admin tools). */
async function buildDeviceMembershipIndex(
    organizationId: string | undefined,
    shellyIDs: string[]
): Promise<Map<string, DeviceMemberships>> {
    const out = new Map<string, DeviceMemberships>();
    if (!organizationId || shellyIDs.length === 0) return out;
    const rows = await readDeviceMemberships(organizationId);
    const interesting = new Set(shellyIDs);
    for (const r of rows) {
        if (!interesting.has(r.subject_id)) continue;
        out.set(r.subject_id, {
            groupIds: r.group_ids ?? [],
            locationId: r.location_id ?? null,
            tagIds: r.tag_ids ?? []
        });
    }
    return out;
}

function redirectToWaitingRoom(method: string) {
    return async (params: any, sender: Caller) => {
        return await Commander.exec(sender, `WaitingRoom.${method}`, params);
    };
}

function relationshipPermissions(
    sender: Caller,
    identityAccessPermissions: IdentityAccessPermissionsFacade,
    identityAccess: IdentityAccessFacade
): DevicesRelationshipPermissions {
    return {
        accessGrantsRead: identityAccessPermissions.canReadPolicies(sender),
        actionsRead: sender.hasCrudPermission('actions', 'read'),
        automationsManage:
            identityAccessPermissions.canManageThisNodeRed(sender),
        alertsRead: sender.hasCrudPermission('alerts', 'read'),
        dashboardsRead: sender.hasCrudPermission('dashboards', 'read'),
        notificationsRead: sender.hasCrudPermission('notifications', 'read'),
        operationsRead: {
            backupRead: sender.hasCrudPermission('devices', 'read'),
            certificateRead: identityAccess.canViewAuthz(sender),
            credentialRead: identityAccess.canViewAuthz(sender),
            firmwareRead: sender.hasCrudPermission('devices', 'read')
        },
        reportsRead: sender.hasCrudPermission('reports', 'read'),
        securityStateRead: identityAccess.canViewAuthz(sender)
    };
}

/** The devices a list may hold: the named ones, or the whole collector. */
function physicalCandidates(scope: ReadonlySet<string> | undefined) {
    if (!scope) return DeviceCollector.getAll();
    const devices: AbstractDevice[] = [];
    for (const shellyID of scope) {
        const device = DeviceCollector.getDevice(shellyID);
        if (device) devices.push(device);
    }
    return devices;
}

/** Narrow accessible devices to {groupId|locationId|shellyID} scope.
 *  Filters are AND'd. Empty scope = full input. */
async function scopeDevicesForTopology(
    devices: readonly AbstractDevice[],
    params: {groupId?: number; locationId?: number; shellyID?: string},
    organizationId: string | undefined
): Promise<AbstractDevice[]> {
    const {groupId, locationId, shellyID} = params;
    if (groupId === undefined && locationId === undefined && !shellyID) {
        return [...devices];
    }
    let result = [...devices];
    if (shellyID) result = result.filter((d) => d.shellyID === shellyID);
    if (groupId === undefined && locationId === undefined) return result;

    const memberships = await buildDeviceMembershipIndex(
        organizationId,
        result.map((d) => d.shellyID)
    );
    // The same rule the device list uses. Topology asking a different question
    // than the list is how a device could appear in one and not the other.
    const filters: Record<string, unknown> = {};
    if (groupId !== undefined) filters.groupId = groupId;
    if (locationId !== undefined) filters.locationId = locationId;
    return result.filter((d) =>
        deviceMatchesFilters(
            physicalFilterView(
                d,
                memberships.get(d.shellyID) ?? NO_FILTER_MEMBERSHIPS
            ),
            filters
        )
    );
}

type DeviceListEntry =
    | {kind: 'physical'; device: AbstractDevice}
    | {kind: 'virtual'; device: VirtualDeviceDto}
    | {kind: 'bluetooth'; device: BluetoothDeviceDto};

function deviceListEntryPosition(entry: DeviceListEntry): DeviceListPosition {
    return entry.kind === 'physical'
        ? {id: entry.device.id, shellyID: entry.device.shellyID}
        : {id: entry.device.deviceListId, shellyID: entry.device.externalId};
}

async function loadAccessibleVirtualDevices(
    sender: Caller,
    filters: Record<string, unknown> | undefined,
    hasFilters: boolean,
    scope?: ReadonlySet<string>
): Promise<VirtualDeviceDto[]> {
    const orgId = sender.getOrganizationId();
    if (!orgId) return [];
    const page = await listVirtualDevices(orgId, {limit: 0});
    let devices = scope
        ? page.items.filter((device) => scope.has(device.externalId))
        : page.items;
    if (hasFilters && filters) {
        const structuralFilters = omitPresenceFilter(filters);
        // A virtual device is assigned to a location like any other, so it has
        // to be filtered on the same membership, not excluded from it.
        const memberships = filtersNeedMemberships(structuralFilters)
            ? await buildDeviceMembershipIndex(
                  orgId,
                  devices.map((device) => device.externalId)
              )
            : undefined;
        devices = devices.filter((device) =>
            virtualDeviceMatchesFilters(
                device,
                structuralFilters,
                memberships?.get(device.externalId) ?? NO_FILTER_MEMBERSHIPS
            )
        );
        devices = await filterVirtualDevicesByProjectedPresence(
            orgId,
            devices,
            filters.presence
        );
    }
    const accessible = await filterReadableVirtualDeviceIds(
        orgId,
        sender,
        devices.map((device) => device.externalId)
    );
    return devices.filter((device) => accessible.has(device.externalId));
}

function virtualDeviceMatchesFilters(
    device: VirtualDeviceDto,
    filters: Record<string, unknown>,
    memberships: DeviceFilterMemberships
): boolean {
    return deviceMatchesFilters(
        {
            shellyID: device.externalId,
            id: device.deviceListId,
            source: 'virtual',
            presence: device.enabled ? 'online' : 'offline',
            model: device.typeKey ?? null,
            kind: device.kind ?? null,
            // No profile is built for a record, so these are unanswerable
            // rather than false. A null never matches, so the filter skips it.
            battery: null,
            componentTypes: [],
            ...memberships
        },
        filters
    );
}

function omitPresenceFilter(
    filters: Record<string, unknown>
): Record<string, unknown> {
    const {presence: _presence, ...rest} = filters;
    return rest;
}

async function filterVirtualDevicesByProjectedPresence(
    organizationId: string,
    devices: readonly VirtualDeviceDto[],
    presence: unknown
): Promise<VirtualDeviceDto[]> {
    if (presence !== 'online' && presence !== 'offline') return [...devices];
    const readModels = await loadVirtualReadModels(organizationId, devices);
    return devices.filter((device) => {
        return (
            projectedListPresence(device, readModels.get(device.externalId)) ===
            presence
        );
    });
}

function projectedListPresence(
    device: VirtualDeviceDto,
    model: DevicesVirtualDeviceReadModel | undefined
): 'online' | 'offline' {
    if (model) return model.presence === 'online' ? 'online' : 'offline';
    return device.enabled ? 'online' : 'offline';
}

async function loadAccessibleBluetoothDevices(
    identityAccess: IdentityAccessFacade,
    sender: Caller,
    filters: Record<string, unknown> | undefined,
    hasFilters: boolean,
    scope?: ReadonlySet<string>
): Promise<BluetoothDeviceDto[]> {
    const orgId = sender.getOrganizationId();
    if (!orgId) return [];
    // Device.List and virtual read-model serialization both need the same full
    // BLU inventory. Use the shared version-aware cache so one request does not
    // issue the multi-thousand-row query twice.
    const cached = await readyDeviceListCache().loadBluetoothCacheForOrg(orgId);
    let devices = scope
        ? [...scope].flatMap((id) => cached.get(id) ?? [])
        : [...cached.values()];
    if (hasFilters && filters) {
        // A promoted BLU child is a device row and can be placed in a location,
        // which is the only way it is ever visible to a location-scoped view.
        const memberships = filtersNeedMemberships(filters)
            ? await buildDeviceMembershipIndex(
                  orgId,
                  devices.map((device) => device.externalId)
              )
            : undefined;
        devices = devices.filter((device) =>
            bluetoothDeviceMatchesFilters(
                device,
                filters,
                memberships?.get(device.externalId) ?? NO_FILTER_MEMBERSHIPS
            )
        );
    }
    if (identityAccess.canCrossOrganizationBoundary(sender)) return devices;
    const accessible = await sender.filterAccessibleDevices(
        devices.map((device) => device.externalId)
    );
    return devices.filter((device) => accessible.has(device.externalId));
}

function bluetoothDeviceMatchesFilters(
    device: BluetoothDeviceDto,
    filters: Record<string, unknown>,
    memberships: DeviceFilterMemberships
): boolean {
    return deviceMatchesFilters(
        {
            shellyID: device.externalId,
            id: device.deviceListId,
            source: 'bluetooth',
            // Same transport health as the row, or BLU never counts as online.
            presence: bluetoothEntryPresence(DeviceCollector.getDevice, device),
            model: device.modelId ?? device.capability ?? null,
            kind: null,
            battery: null,
            componentTypes: [],
            ...memberships
        },
        filters
    );
}

async function serializeDeviceListEntries(
    entries: readonly DeviceListEntry[],
    organizationId: string | undefined,
    detailSet: Set<string> | undefined
): Promise<ShellyDeviceExternal[]> {
    const ids = entries.map((entry) =>
        entry.kind === 'physical'
            ? entry.device.shellyID
            : entry.device.externalId
    );
    const memberships = await buildDeviceMembershipIndex(organizationId, ids);
    const physicalIds = entries
        .filter((entry) => entry.kind === 'physical')
        .map((entry) => entry.device.shellyID);
    const [hiddenSourceKeys, {kinds, decorations}] = await Promise.all([
        listHiddenSourceKeys(organizationId, physicalIds),
        // One batch read answers every row type; no per-row Device.GetKind.
        organizationId
            ? listDeviceKindsAndDecorations(organizationId, ids, physicalIds)
            : listDeviceKinds(ids, organizationId).then((kinds) => ({
                  kinds,
                  decorations: new Map<string, DeviceDecoration>()
              }))
    ]);
    const readModels = await loadVirtualReadModels(
        organizationId,
        entries
            .filter(
                (entry): entry is Extract<DeviceListEntry, {kind: 'virtual'}> =>
                    entry.kind === 'virtual'
            )
            .map((entry) => entry.device)
    );
    return entries.map((entry) => {
        let row =
            entry.kind === 'physical'
                ? entry.device.toListJSON(detailSet)
                : entry.kind === 'virtual'
                  ? serializeVirtualDeviceEntry(
                        entry.device,
                        detailSet,
                        readModels.get(entry.device.externalId)
                    )
                  : bluetoothEntryToListJSON(
                        DeviceCollector.getDevice,
                        entry.device,
                        detailSet
                    );
        if (entry.kind === 'physical') {
            row = hideExtractedSourceComponents(
                row,
                hiddenSourceKeys.get(row.shellyID)
            );
            applyDeviceOverride(row, decorations.get(row.shellyID));
        }
        return redactDeviceResponseSecrets({
            ...row,
            ...(memberships.get(row.shellyID) ?? NO_MEMBERSHIPS),
            kind: kinds.get(row.shellyID) ?? null
        });
    });
}

// Merge the per-device visual override into the slim list row so device
// cards render a custom image or colored icon. Copies info so the override
// never mutates the device's shared in-memory #info.
function applyDeviceOverride(
    row: {
        info?: {
            imageAssetId?: string | null;
            icon?: string;
            accent?: string;
        } | null;
    },
    decoration: DeviceDecoration | undefined
): void {
    if (!decoration || !row.info) return;
    row.info = {
        ...row.info,
        imageAssetId: decoration.imageAssetId,
        ...(decoration.icon ? {icon: decoration.icon} : {}),
        ...(decoration.accent ? {accent: decoration.accent} : {})
    };
}

// Components that now belong to another device: extracted into a virtual
// device or promoted to a BLU device. Every serialized host row hides them.
async function listHiddenSourceKeys(
    organizationId: string | undefined,
    physicalIds: readonly string[]
): Promise<Map<string, Set<string>>> {
    const [extracted, bluetooth] = await Promise.all([
        listExtractedSourceKeysByHost(organizationId, physicalIds),
        listBluetoothSourceKeysByGateway(organizationId, physicalIds)
    ]);
    return mergeHiddenComponentKeyMaps(extracted, bluetooth);
}

function mergeHiddenComponentKeyMaps(
    first: Map<string, Set<string>>,
    second: Map<string, Set<string>>
): Map<string, Set<string>> {
    if (first.size === 0) return second;
    if (second.size === 0) return first;
    const merged = new Map(first);
    for (const [externalId, keys] of second) {
        const target = merged.get(externalId) ?? new Set<string>();
        for (const key of keys) target.add(key);
        merged.set(externalId, target);
    }
    return merged;
}

function serializeVirtualDeviceEntry(
    device: VirtualDeviceDto,
    detailSet: Set<string> | undefined,
    readModel: DevicesVirtualDeviceReadModel | undefined
): ShellyDeviceExternal {
    const hostExternalId = extractedSourceHostExternalId(device);
    const host = hostExternalId
        ? DeviceCollector.getDevice(hostExternalId)
        : null;
    return serializeVirtualDeviceRow({
        device,
        detailSet,
        readModel,
        hostPresence: host?.presence ?? null
    });
}

async function loadVirtualReadModels(
    organizationId: string | undefined,
    devices: readonly VirtualDeviceDto[]
): Promise<Map<string, DevicesVirtualDeviceReadModel>> {
    if (!organizationId || devices.length === 0) return new Map();
    const bluCache =
        await readyDeviceListCache().loadBluetoothCacheForOrg(organizationId);
    return buildVirtualDeviceReadModels(
        {organizationId, devices},
        createDeviceCollectorSnapshotFetcher(
            DeviceCollector.getDevice,
            (externalId) => bluCache.get(externalId)
        )
    );
}

async function loadStoredDeviceForGet(
    organizationId: string | undefined,
    shellyID: string,
    sender: Caller
): Promise<ShellyDeviceExternal | null> {
    if (!organizationId) return null;
    const virtualDevice = await getVirtualDevice(organizationId, shellyID);
    if (virtualDevice) {
        await requireVirtualDeviceSourceReads(organizationId, sender, [
            shellyID
        ]);
        const readModels = await loadVirtualReadModels(organizationId, [
            virtualDevice
        ]);
        const baseRow = virtualDeviceToFullJSON(virtualDevice);
        const enriched =
            readModels.get(virtualDevice.externalId) === undefined
                ? baseRow
                : mergeReadModelIntoRow(
                      baseRow,
                      readModels.get(virtualDevice.externalId)!
                  );
        return withMemberships(
            applyStoredVirtualDeviceHealth(enriched, virtualDevice),
            organizationId
        );
    }
    const bluetoothDevice = await getBluetoothDevice(organizationId, shellyID);
    if (bluetoothDevice) {
        const gateway = bluetoothPrimaryGatewaySnapshot(
            DeviceCollector.getDevice,
            bluetoothDevice
        );
        const enrichedBluetoothDevice = enrichBluetoothDeviceWithGatewayStatus(
            bluetoothDevice,
            gateway
        );
        return withMemberships(
            bluetoothDeviceToFullJSON(
                enrichedBluetoothDevice,
                gateway?.presence ?? null,
                projectBluetoothComponentStatus({
                    device: enrichedBluetoothDevice,
                    gateway
                })
            ),
            organizationId
        );
    }
    return null;
}

function applyStoredVirtualDeviceHealth(
    row: ShellyDeviceExternal,
    device: VirtualDeviceDto
): ShellyDeviceExternal {
    const hostExternalId = extractedSourceHostExternalId(device);
    if (!hostExternalId) return row;
    const host = DeviceCollector.getDevice(hostExternalId);
    return applyExtractedSourceHealth(row, host?.presence ?? null);
}

async function withMemberships(
    row: ShellyDeviceExternal,
    organizationId: string
): Promise<ShellyDeviceExternal> {
    const memberships = await buildDeviceMembershipIndex(organizationId, [
        row.shellyID
    ]);
    return {
        ...row,
        ...(memberships.get(row.shellyID) ?? NO_MEMBERSHIPS)
    };
}

// Validate a device kind; on rejection, count it before rethrowing so the
// caller's happy path stays free of error-handling noise.
async function rejectInvalidDeviceKind(
    kind: string | null,
    organizationId: string
): Promise<void> {
    try {
        await assertDeviceKindAllowed(kind, organizationId);
    } catch (err) {
        incrementCounter('fm_device_kind_invalid_rejected');
        throw err;
    }
}

// A field is composed from a channel and a component path, so it may open
// with a digit: 8_0:em.total_act_power is what an energy meter card asks for.
// The guard keeps out anything that is not a field name; it does not care
// which character comes first.
export const STATUS_RANGE_FIELD = /^[\w][\w:.-]*$/;
const STATUS_RANGE_MAX_MS = 24 * 60 * 60 * 1000;

interface ResolvedStatusRange {
    shellyID: string;
    field: string;
    energy: StatusFieldEnergy | undefined;
    internalIds: number[];
    fromDate: Date;
    toDate: Date;
}

// Shared validation + id resolution for timeline and history reads.
async function resolveStatusRange(
    params: DeviceTimeRangeParams
): Promise<ResolvedStatusRange> {
    const {shellyID, field, from, to} = params;
    if (!STATUS_RANGE_FIELD.test(field)) {
        throw RpcError.InvalidParams('field contains invalid characters');
    }
    const query = statusFieldQuery(field);
    const energy = energyOfStatusField(field);
    if (query && !energy) {
        throw RpcError.InvalidParams(
            `field is not kept in status history; use ${query}`
        );
    }
    const fromDate = new Date(from);
    const toDate = new Date(to);
    if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())) {
        throw RpcError.InvalidParams(
            'from and to must be valid ISO date strings'
        );
    }
    if (toDate <= fromDate) {
        throw RpcError.InvalidParams('to must be after from');
    }
    if (toDate.getTime() - fromDate.getTime() > STATUS_RANGE_MAX_MS) {
        fromDate.setTime(toDate.getTime() - STATUS_RANGE_MAX_MS);
    }
    const {internalIds} = await PostgresProvider.resolveDeviceIds([shellyID]);
    return {shellyID, field, energy, internalIds, fromDate, toDate};
}

// Empty success shape when shellyID resolves to no internal ids.
function emptyStatusRangeResponse(range: ResolvedStatusRange) {
    return {
        shellyID: range.shellyID,
        field: range.field,
        data: [] as never[],
        from: range.fromDate.toISOString(),
        to: range.toDate.toISOString()
    };
}

@Injectable()
export default class DeviceComponent extends Component<any> {
    private readonly deviceLogger = getLogger('DeviceComponent');

    constructor(
        private readonly identityAccess: IdentityAccessFacade,
        private readonly audit: AuditFacade,
        private readonly configurationProfiles: ConfigurationProfilesService,
        private readonly identityAccessPermissions: IdentityAccessPermissionsFacade
    ) {
        super('device', {viewer_visible: true});
    }

    protected override configureMethods(): void {
        // Setup waiting room redirects
        // Permission checks must be against 'waiting_room' component,
        // not 'devices', since these methods redirect to WaitingRoomComponent.
        // noAudit on all redirects — the inner WaitingRoom.* call is the
        // canonical audit point, so outer+inner would otherwise double-log.
        for (const method of REDIRECT_METHODS) {
            this.addMethod(method, redirectToWaitingRoom(method), {
                noAudit: true,
                checkPermissions: (sender: Caller) => {
                    const operation = methodToCrudOperation(method);
                    if (!operation) return sender.canWrite();
                    return this.identityAccess.isComponentPermissionAllowed(
                        this.identityAccess.canPerformComponentOperation(
                            sender,
                            'waiting_room',
                            operation
                        )
                    );
                }
            });
        }
    }

    override getStatus(params?: any): Record<string, any> {
        const len = Object.keys(params ?? {}).length;
        if (len === 0 || typeof params.id !== 'string') {
            const keys = Array.from(DeviceCollector.getAllShellyIDs());
            return {devices_size: keys.length, devices: keys};
        }
        const device = DeviceCollector.getDevice(params.id);
        if (device) return device.status;
        return {};
    }

    override getConfig(params?: any) {
        if (typeof params?.id === 'string') {
            const device = DeviceCollector.getDevice(params.id);
            if (device) return device.config;
        }
        return {};
    }

    // Sender-aware variants — register as the actual RPC methods in
    // addDefaultMethods so the base sync signature stays intact for
    // every non-WS caller (PluginLoader, AlexaComponent override, etc).
    async #getStatusForSender(
        params: any,
        sender: Caller
    ): Promise<Record<string, any>> {
        if (typeof params?.id === 'string') {
            const device = DeviceCollector.getDevice(params.id);
            if (!device) return {};
            if (
                !(await this.identityAccessPermissions.canReadDeviceFieldAsync(
                    sender,
                    params.id
                ))
            ) {
                return {};
            }
            return device.status;
        }
        const all = Array.from(DeviceCollector.getAllShellyIDs());
        const keys = this.identityAccess.canCrossOrganizationBoundary(sender)
            ? all
            : Array.from(await sender.filterAccessibleDevices(all));
        return {devices_size: keys.length, devices: keys};
    }

    async #getConfigForSender(
        params: any,
        sender: Caller
    ): Promise<Record<string, any>> {
        if (typeof params?.id !== 'string') return {};
        const device = DeviceCollector.getDevice(params.id);
        if (!device) return {};
        if (
            !(await this.identityAccessPermissions.canReadDeviceFieldAsync(
                sender,
                params.id
            ))
        ) {
            return {};
        }
        return device.config;
    }

    protected override configureDefaultReadMethods(): void {
        this.replaceDefaultReadMethods({
            getStatus: (params, sender) =>
                this.#getStatusForSender(params, sender),
            getConfig: (params, sender) =>
                this.#getConfigForSender(params, sender)
        });
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return DEVICE_DESCRIBE;
    }

    @Component.NoAudit
    @Component.Expose('Topology')
    @Component.CrudPermission('devices', 'read')
    async topology(rawParams: unknown, sender: Caller) {
        const params = validateOrThrow<DeviceTopologyParams>(
            rawParams ?? {},
            DEVICE_TOPOLOGY_PARAMS_SCHEMA
        );
        const devices = await this.loadAccessibleDevices(
            sender,
            undefined,
            false
        );
        if (devices === null) return {nodes: [], edges: []};

        const scoped = await scopeDevicesForTopology(
            devices,
            params,
            sender.getOrganizationId()
        );
        if (scoped.length === 0) return {nodes: [], edges: []};

        const snapshots: DeviceSnapshot[] = scoped.map((device) => {
            const config = device.config ?? {};
            const bthomeDevices: Record<
                string,
                {addr?: string; name?: string | null}
            > = {};
            const thermostats: Record<string, {actuator?: string}> = {};
            for (const [key, cfg] of Object.entries(config)) {
                if (!cfg || typeof cfg !== 'object') continue;
                if (key.startsWith('bthomedevice:')) {
                    const c = cfg as {addr?: unknown; name?: unknown};
                    bthomeDevices[key] = {
                        addr: typeof c.addr === 'string' ? c.addr : undefined,
                        name: typeof c.name === 'string' ? c.name : null
                    };
                } else if (key.startsWith('thermostat:')) {
                    const c = cfg as {actuator?: unknown};
                    thermostats[key] = {
                        actuator:
                            typeof c.actuator === 'string'
                                ? c.actuator
                                : undefined
                    };
                }
            }
            return {
                shellyID: device.shellyID,
                name: (device.info as {name?: string | null})?.name ?? null,
                presence: device.presence,
                bthomeDevices,
                thermostats
            };
        });

        return buildDeviceTopology(snapshots);
    }

    @Component.NoAudit
    @Component.Expose('Relationships.Get')
    @Component.CrudPermission('devices', 'read', (params) => params?.shellyID)
    async relationshipsGet(rawParams: unknown, sender: Caller) {
        const params = validateOrThrow<DeviceRelationshipsGetParams>(
            rawParams ?? {},
            DEVICE_RELATIONSHIPS_GET_PARAMS_SCHEMA
        );
        return await getDeviceRelationships({
            organizationId: sender.getOrganizationId(),
            params,
            filterAccessibleDevices: (externalIds) =>
                sender.filterAccessibleDevices([...externalIds]),
            readableResources:
                await this.identityAccess.readableResourceAllowlistsAsync(
                    sender
                ),
            permissions: relationshipPermissions(
                sender,
                this.identityAccessPermissions,
                this.identityAccess
            )
        });
    }

    @Component.NoAudit
    @Component.Expose('Relationships.Query')
    @Component.CrudPermission('devices', 'read')
    async relationshipsQuery(rawParams: unknown, sender: Caller) {
        const params = validateOrThrow<DeviceRelationshipsQueryParams>(
            rawParams ?? {},
            DEVICE_RELATIONSHIPS_QUERY_PARAMS_SCHEMA
        );
        return await queryDeviceRelationships({
            organizationId: sender.getOrganizationId(),
            params,
            filterAccessibleDevices: (externalIds) =>
                sender.filterAccessibleDevices([...externalIds]),
            readableResources:
                await this.identityAccess.readableResourceAllowlistsAsync(
                    sender
                ),
            permissions: relationshipPermissions(
                sender,
                this.identityAccessPermissions,
                this.identityAccess
            )
        });
    }

    @Component.NoAudit
    @Component.Expose('List')
    @Component.NoPermissions
    async list(rawParams: unknown, sender: Caller) {
        const params = validateOrThrow<DeviceListParams>(
            rawParams ?? {},
            DEVICE_LIST_PARAMS_SCHEMA
        );
        const filters = params.filters;
        // Belt and braces with the schema: a filter the matcher cannot answer
        // must say so. Returning an empty list for a typo is how a whole
        // location's devices looked like they had vanished.
        assertKnownDeviceFilters(filters);
        const entries = await this.loadOrderedDeviceListEntries(sender, {
            filters,
            scope: params.shellyIDs ? new Set(params.shellyIDs) : undefined
        });
        const page = pageDeviceList(entries ?? [], {
            positionOf: deviceListEntryPosition,
            request: params,
            bounds: {
                defaultLimit: tuning.device.listDbPageMax,
                maxLimit: DEVICE_LIST_MAX_LIMIT
            }
        });
        const rows = await serializeDeviceListEntries(
            page.items,
            sender.getOrganizationId(),
            parseIncludeSet(params.include)
        );
        return {
            ...buildListResponse(
                rows,
                entries?.length ?? 0,
                page.limit,
                page.offset
            ),
            next_cursor: page.nextCursor
        };
    }

    @Component.NoAudit
    @Component.Expose('GetInfo', {params: DeviceShellyOnlyParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (params) => params?.shellyID)
    async getInfo(rawParams: DeviceShellyOnlyParamsSchemaDto, sender: Caller) {
        const {shellyID} = rawParams;
        if (isDeleted(shellyID)) throw RpcError.DeviceNotFound();
        const device = DeviceCollector.getDevice(shellyID);
        if (device) return {...device.info, shellyID};
        const orgId = sender.getOrganizationId();
        if (orgId) {
            const virtualDevice = await getVirtualDevice(orgId, shellyID);
            if (virtualDevice) {
                return virtualDeviceToListJSON(virtualDevice).info;
            }
            const bluetoothDevice = await getBluetoothDevice(orgId, shellyID);
            if (bluetoothDevice) {
                return bluetoothDeviceToListJSON(bluetoothDevice).info;
            }
        }
        return {};
    }

    @Component.Expose('GetSetup')
    @Component.CrudPermission('configurations', 'read', () => undefined)
    async getSetup(rawParams: unknown, sender: Caller) {
        const {
            mode = 'json',
            profileKey,
            configName,
            expectedConfig
        } = validateOrThrow<DeviceGetSetupParams>(
            rawParams,
            DEVICE_GET_SETUP_PARAMS_SCHEMA
        );

        const setup =
            await this.configurationProfiles.readReadableConfigurationProfiles(
                sender
            );

        if (mode === 'rpc') {
            return this.configurationProfiles.exportConfigurationProfilesRpc(
                setup,
                {
                    profileKey,
                    configName,
                    expectedConfig
                }
            );
        }
        return setup;
    }

    @Component.Expose('GetConfigurationCatalog', {
        params: DeviceNoParamsSchemaDto
    })
    @Component.CrudPermission('configurations', 'read', () => undefined)
    getConfigurationCatalog(_rawParams: DeviceNoParamsSchemaDto) {
        return {version: 1, components: structuredClone(CONFIGURATION_CATALOG)};
    }

    @Component.Expose('ValidateConfiguration', {
        params: DeviceValidateConfigurationParamsSchemaDto
    })
    @Component.CrudPermission('configurations', 'read', () => undefined)
    validateConfiguration(
        rawParams: DeviceValidateConfigurationParamsSchemaDto
    ) {
        const {config} = rawParams;
        return validateConfiguration(config);
    }

    @Component.Expose('Call', {params: DeviceCallParamsSchemaDto})
    @Component.CrudPermission(
        'devices',
        'execute',
        (params) => params?.shellyID
    )
    async directCall(rawParams: DeviceCallParamsSchemaDto, sender: Caller) {
        const params = rawParams;
        await this.audit.noteActionRun(sender, rawParams, params.actionId);
        if (params.method.length > tuning.device.callMaxMethodLength) {
            throw RpcError.InvalidParams(
                `method must be at most ${tuning.device.callMaxMethodLength} characters`
            );
        }
        if (
            serializedByteLength(params.params) >
            tuning.device.callMaxParamsBytes
        ) {
            throw RpcError.InvalidParams(
                `params must be at most ${tuning.device.callMaxParamsBytes} bytes when serialized`
            );
        }

        assertFirmwareMethodAllowed(params.method, params.params);

        const device = DeviceCollector.getDevice(params.shellyID);
        if (!device) {
            throw RpcError.DeviceNotFound();
        }

        return await device.sendRPC(params.method, params.params);
    }

    /**
     * The same device method, on many devices, as one action.
     *
     * Exists so that "turn the kitchen lights off" is one thing a human
     * approves rather than twelve. Twelve prompts is not twelve times the
     * safety — people click through them, and then they click through the
     * thirteenth that mattered.
     *
     * It widens nothing. Every device is permission-checked separately,
     * through the same function the single-device call uses, and a device the
     * caller cannot touch is reported as refused rather than silently skipped
     * — a partial result that looked complete would be worse than an error.
     */
    @Component.Expose('CallMany')
    // Coarse gate: does this caller hold execute on devices at all. It passes
    // no item id on purpose — there is no single item — and the real boundary
    // is the per-device check inside, which asks the same question once per
    // shellyID. Declared so the transport-auth matrix records how this method
    // is guarded rather than falling back to "inherited".
    @Component.CrudPermission('devices', 'execute', () => undefined)
    async directCallMany(rawParams: unknown, sender: Caller) {
        const params = validateOrThrow<DeviceCallManyParams>(
            rawParams,
            DEVICE_CALL_MANY_PARAMS_SCHEMA
        );
        await this.audit.noteActionRun(sender, rawParams, params.actionId);
        if (params.method.length > tuning.device.callMaxMethodLength) {
            throw RpcError.InvalidParams(
                `method must be at most ${tuning.device.callMaxMethodLength} characters`
            );
        }
        if (
            serializedByteLength(params.params) >
            tuning.device.callMaxParamsBytes
        ) {
            throw RpcError.InvalidParams(
                `params must be at most ${tuning.device.callMaxParamsBytes} bytes when serialized`
            );
        }
        assertFirmwareMethodAllowed(params.method, params.params);
        // The cap bounds what one "yes" can do, and keeps the list short
        // enough that the human approving it can actually read it.
        const max = tuning.device.callManyMaxDevices;
        if (params.shellyIDs.length > max) {
            throw RpcError.InvalidParams(
                `shellyIDs must contain at most ${max} devices`
            );
        }
        // Duplicates would run the method twice on one device and report it
        // twice, so the count the human approved would not match reality.
        const shellyIDs: string[] = [...new Set(params.shellyIDs)];

        const results = await Promise.all(
            shellyIDs.map(async (shellyID) => {
                const allowed =
                    await this.permissionPolicy.canPerformCrudOperation({
                        sender,
                        component: 'devices',
                        operation: 'execute',
                        itemId: shellyID
                    });
                if (!allowed) {
                    return {shellyID, ok: false, error: 'PermissionDenied'};
                }
                const device = DeviceCollector.getDevice(shellyID);
                if (!device) {
                    return {shellyID, ok: false, error: 'DeviceNotFound'};
                }
                try {
                    return {
                        shellyID,
                        ok: true,
                        result: await device.sendRPC(
                            params.method,
                            params.params
                        )
                    };
                } catch (error) {
                    return {
                        shellyID,
                        ok: false,
                        error:
                            error instanceof Error
                                ? error.message
                                : String(error)
                    };
                }
            })
        );
        const failed = results.filter((r) => !r.ok).length;
        return {
            method: params.method,
            requested: shellyIDs.length,
            succeeded: shellyIDs.length - failed,
            failed,
            results
        };
    }

    @Component.NoAudit
    @Component.Expose('Get', {params: DeviceShellyOnlyParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (params) => params?.shellyID)
    async get(rawParams: DeviceShellyOnlyParamsSchemaDto, sender: Caller) {
        const {shellyID} = rawParams;

        const orgId = sender.getOrganizationId();

        if (isDeleted(shellyID)) throw RpcError.DeviceNotFound();
        const device = DeviceCollector.getDevice(shellyID);
        if (!device) {
            const storedDevice = await loadStoredDeviceForGet(
                orgId,
                shellyID,
                sender
            );
            if (!storedDevice) throw RpcError.DeviceNotFound();
            const [kindStored, costCenter] = await Promise.all([
                getDeviceKind(shellyID, orgId),
                getDeviceCostCenter(shellyID, orgId)
            ]);
            return redactDeviceResponseSecrets({
                ...storedDevice,
                costCenter,
                kind: kindStored
            });
        }

        const [memberships, kind, costCenter, hiddenSourceKeys] =
            await Promise.all([
                buildDeviceMembershipIndex(orgId, [shellyID]),
                getDeviceKind(shellyID, orgId),
                getDeviceCostCenter(shellyID, orgId),
                listHiddenSourceKeys(orgId, [shellyID])
            ]);
        return redactDeviceResponseSecrets({
            ...hideSourceEntities(
                device.toJSON(),
                hiddenSourceKeys.get(shellyID)
            ),
            ...(memberships.get(shellyID) ?? NO_MEMBERSHIPS),
            costCenter,
            kind
        });
    }

    @Component.Expose('Delete', {params: DeviceShellyOnlyParamsSchemaDto})
    @Component.CrudPermission('devices', 'delete')
    async delete(rawParams: DeviceShellyOnlyParamsSchemaDto, sender: Caller) {
        const {shellyID} = rawParams;

        const rec = await PostgresProvider.accessControl(shellyID);
        if (!rec?.id) {
            throw RpcError.InvalidParams(
                `Could not resolve internal id for ${shellyID}`
            );
        }

        await denyDevice(rec.id, sender.getUser()?.username);
        // Demote this gateway's promoted BLU children first, so deleting it
        // can't leave them as orphaned "online" ghost devices.
        await demoteAllChildrenOfGateway(shellyID);
        const orgId = sender.getOrganizationId();
        const actor = sender.getUser();
        const actorUserId = sender.getUserId();
        // A deleted device is never evaluated again, so its open alerts close
        // in the same transaction; the closed rows drive the live update.
        const closedAlerts = await withPostgresTransaction(async (txId) => {
            const rows = orgId
                ? await resolveOpenAlertsForDeletedDevice({
                      organizationId: orgId,
                      deviceId: rec.id,
                      actorUserId:
                          actorUserId && actorUserId !== '<UNAUTHORIZED>'
                              ? actorUserId
                              : null,
                      actorDisplayName:
                          actor?.displayName ?? actor?.username ?? null,
                      txId
                  })
                : [];
            // Mark only: no tenant owner key here; the purge worker deletes it.
            await PostgresProvider.deviceMarkForPurge(rec.id, txId);
            return rows;
        });
        emitResolvedAlerts(closedAlerts);
        // Hidden and unreadable until the purge removes the row, here and on every peer.
        markDeleted(shellyID);
        fireAndForget('publishDevice.purge-marked', () =>
            publishDevice({kind: 'purge-marked', shellyID})
        );
        // Bump access version so cached accessible-device sets drop the row.
        if (orgId) {
            this.identityAccess.bumpOrganizationAccessVersion(orgId);
            EventDistributor.emitDeviceDeleted({
                externalId: shellyID,
                source: 'physical',
                orgId
            });
        }
        return {deleted: shellyID};
    }

    // Soft delete: hide the device, keep its id and history. Reversible via
    // Restore. The everyday "Delete" in the UI maps here; Delete above is the
    // deliberate hard purge.
    @Component.Expose('Retire', {params: DeviceShellyOnlyParamsSchemaDto})
    @Component.CrudPermission('devices', 'delete')
    async retire(rawParams: DeviceShellyOnlyParamsSchemaDto, sender: Caller) {
        const {shellyID} = rawParams;
        const rec = await PostgresProvider.accessControl(shellyID);
        if (!rec?.id) {
            throw RpcError.InvalidParams(
                `Could not resolve internal id for ${shellyID}`
            );
        }
        await PostgresProvider.deviceRetire(shellyID);
        markRetired(shellyID);
        // Bumps the access version, which is part of the device-list cache key,
        // so the next list rebuilds without this device.
        const orgId = sender.getOrganizationId();
        if (orgId) this.identityAccess.bumpOrganizationAccessVersion(orgId);
        return {retired: shellyID};
    }

    @Component.Expose('Restore', {params: DeviceShellyOnlyParamsSchemaDto})
    @Component.CrudPermission('devices', 'delete')
    async restore(rawParams: DeviceShellyOnlyParamsSchemaDto, sender: Caller) {
        const {shellyID} = rawParams;
        try {
            await PostgresProvider.deviceRestore(shellyID);
        } catch (err) {
            // Device.Delete is irreversible: a device waiting for its purge is gone.
            if ((err as {code?: string})?.code === 'P0002') {
                throw RpcError.DeviceNotFound();
            }
            throw err;
        }
        markRestored(shellyID);
        const orgId = sender.getOrganizationId();
        // Re-register in case it was retired while offline and dropped from the
        // collector; already-present devices are skipped.
        await loadSavedDevices({orgId, skipRegistered: true});
        if (orgId) this.identityAccess.bumpOrganizationAccessVersion(orgId);
        return {restored: shellyID};
    }

    @Component.NoAudit
    @Component.Expose('ListRetired')
    @Component.CrudPermission('devices', 'read')
    async listRetired(rawParams: unknown, sender: Caller) {
        validateOrThrow<Record<string, never>>(
            rawParams ?? {},
            DEVICE_NO_PARAMS_SCHEMA
        );
        const orgId = sender.getOrganizationId();
        if (!orgId) throw RpcError.Unauthorized();
        const result = await PostgresProvider.listRetiredDevices(orgId);
        return {devices: result?.rows ?? []};
    }

    @Component.NoAudit
    @Component.Expose('CheckReplacement', {
        params: DeviceCheckReplacementParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read')
    async checkReplacement(
        params: DeviceCheckReplacementParamsSchemaDto,
        sender: Caller
    ) {
        const orgId = sender.getOrganizationId();
        if (!orgId) throw RpcError.Unauthorized();
        await Promise.all([
            this.identityAccess.requireComponentPermissionAsync(
                sender,
                'devices',
                'read',
                params.oldShellyID
            ),
            this.identityAccess.requireComponentPermissionAsync(
                sender,
                'devices',
                'read',
                params.newShellyID
            )
        ]);
        return await checkReplacement({
            organizationId: orgId,
            oldShellyID: params.oldShellyID,
            newShellyID: params.newShellyID
        });
    }

    @Component.Expose('ReplaceHardware', {
        params: DeviceReplaceHardwareParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update')
    async replaceHardware(
        params: DeviceReplaceHardwareParamsSchemaDto,
        sender: Caller
    ) {
        const orgId = sender.getOrganizationId();
        if (!orgId) throw RpcError.Unauthorized();
        await Promise.all([
            this.identityAccess.requireComponentPermissionAsync(
                sender,
                'devices',
                'update',
                params.oldShellyID
            ),
            this.identityAccess.requireComponentPermissionAsync(
                sender,
                'devices',
                'update',
                params.newShellyID
            )
        ]);
        try {
            return await replaceHardware({
                organizationId: orgId,
                oldShellyID: params.oldShellyID,
                newShellyID: params.newShellyID,
                confirmedMapping: params.confirmedMapping,
                confirmedBy: sender.getUser()?.username ?? null
            });
        } catch (err) {
            throw RpcError.InvalidParams((err as Error).message);
        }
    }

    @Component.Expose('GetKind', {params: DeviceShellyOnlyParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (params) => params?.shellyID)
    async getKind(rawParams: DeviceShellyOnlyParamsSchemaDto, sender: Caller) {
        const {shellyID} = rawParams;
        const orgId = sender.getOrganizationId();
        const [kind, costCenter] = await Promise.all([
            getDeviceKind(shellyID, orgId),
            getDeviceCostCenter(shellyID, orgId)
        ]);
        return {shellyID, kind, costCenter};
    }

    @Component.Expose('SetKind', {params: DeviceKindSetParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (params) => params?.shellyID)
    async setKind(params: DeviceKindSetParamsSchemaDto, sender: Caller) {
        const orgId = sender.getOrganizationId();
        if (!orgId) throw RpcError.Unauthorized();
        await rejectInvalidDeviceKind(params.kind, orgId);
        const found = await setDeviceKind({
            shellyID: params.shellyID,
            kind: params.kind,
            costCenter: params.costCenter,
            organizationId: orgId
        });
        if (!found) {
            throw RpcError.NotFound('Device', params.shellyID);
        }
        incrementCounter('fm_device_kind_set');
        return {shellyID: params.shellyID, kind: params.kind};
    }

    @Component.Expose('SetJournalDebug', {
        params: DeviceSetJournalDebugParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (params) => params?.shellyID)
    async setJournalDebug(
        params: DeviceSetJournalDebugParamsSchemaDto,
        sender: Caller
    ) {
        const orgId = sender.getOrganizationId();
        if (!orgId) throw RpcError.Unauthorized();
        try {
            const {until} = await setJournalDebug({
                organizationId: orgId,
                deviceId: params.shellyID,
                minutes: params.minutes,
                userId: sender.getUserId()
            });
            return {shellyID: params.shellyID, until};
        } catch (error) {
            throw translatePgError(error, 'Device.SetJournalDebug');
        }
    }

    @Component.Expose('SetEmLiveDebug', {
        params: DeviceSetEmLiveDebugParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (params) => params?.shellyID)
    async setEmLiveDebug(
        params: DeviceSetEmLiveDebugParamsSchemaDto,
        sender: Caller
    ): Promise<DeviceSetEmLiveDebugResult> {
        const orgId = sender.getOrganizationId();
        if (!orgId) throw RpcError.Unauthorized();
        try {
            const {until} = await setEmLiveDebug({
                organizationId: orgId,
                shellyId: params.shellyID,
                hours: params.enabled ? tuning.energy.liveDebugHours : 0,
                userId: sender.getUserId()
            });
            return {shellyID: params.shellyID, until};
        } catch (error) {
            throw translatePgError(error, 'Device.SetEmLiveDebug');
        }
    }

    @Component.NoAudit
    @Component.Expose('GetEmLiveDebug', {
        params: DeviceGetEmLiveDebugParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (params) => params?.shellyID)
    async getEmLiveDebug(
        params: DeviceGetEmLiveDebugParamsSchemaDto,
        sender: Caller
    ): Promise<DeviceGetEmLiveDebugResult> {
        const orgId = sender.getOrganizationId();
        if (!orgId) throw RpcError.Unauthorized();
        const page = await readEmLiveDebug({
            organizationId: orgId,
            shellyId: params.shellyID,
            after: params.after ?? 0,
            limit: params.limit ?? EM_LIVE_DEBUG_PAGE_DEFAULT
        });
        if (!page) throw RpcError.Domain('ResourceNotFound');
        return {shellyID: params.shellyID, ...page};
    }

    @Component.Expose('SetImage')
    @Component.CrudPermission('devices', 'update', (params) => params?.shellyID)
    async setImage(
        rawParams: unknown,
        sender: Caller
    ): Promise<DeviceSetImageResult> {
        const params = validateOrThrow<DeviceSetImageParams>(
            rawParams,
            DEVICE_SET_IMAGE_PARAMS_SCHEMA
        );
        const orgId = sender.getOrganizationId();
        if (!orgId) throw RpcError.Unauthorized();
        const requested: DeviceDecoration = {
            imageAssetId: params.imageAssetId,
            icon: params.icon ?? null,
            accent: params.accent ?? null
        };
        const conflict = decorationConflict(requested);
        if (conflict) throw RpcError.InvalidParams(conflict);
        await assertAssetBelongsToOrg(orgId, requested.imageAssetId);
        const decoration = await setDeviceDecoration({
            organizationId: orgId,
            shellyID: params.shellyID,
            decoration: requested
        });
        if (!decoration) throw RpcError.Domain('ResourceNotFound');
        return {shellyID: params.shellyID, ...decoration};
    }

    @Component.NoAudit
    @Component.Expose('GetImage', {params: DeviceShellyOnlyParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (params) => params?.shellyID)
    async getImage(
        rawParams: DeviceShellyOnlyParamsSchemaDto,
        sender: Caller
    ): Promise<DeviceSetImageResult> {
        const {shellyID} = rawParams;
        const orgId = sender.getOrganizationId();
        if (!orgId) throw RpcError.Unauthorized();
        const decoration = await getDeviceDecoration(orgId, shellyID);
        return {shellyID, ...decoration};
    }

    @Component.NoAudit
    @Component.Expose('GetDeviceChannels', {
        params: DeviceShellyOnlyParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (params) => params?.shellyID)
    getDeviceChannels(rawParams: DeviceShellyOnlyParamsSchemaDto) {
        const {shellyID} = rawParams;
        const device = DeviceCollector.getDevice(shellyID);
        if (!device) return {emChannels: [], em1Channels: []};

        const status = device.status || {};
        const emChannels: {
            channel: number;
            act_power: number | null;
            voltage: number | null;
            current: number | null;
        }[] = [];
        const em1Channels: {
            channel: number;
            act_power: number | null;
            voltage: number | null;
            current: number | null;
        }[] = [];

        const addEm1Channel = (channel: number, reading: any): void => {
            em1Channels.push({
                channel,
                act_power:
                    typeof reading.act_power === 'number'
                        ? reading.act_power
                        : null,
                voltage:
                    typeof reading.voltage === 'number'
                        ? reading.voltage
                        : null,
                current:
                    typeof reading.current === 'number' ? reading.current : null
            });
        };

        for (let i = 0; i < 5; i++) {
            const em = status[`em:${i}`];
            if (em) {
                emChannels.push({
                    channel: i,
                    act_power:
                        typeof em.act_power === 'number' ? em.act_power : null,
                    voltage: typeof em.voltage === 'number' ? em.voltage : null,
                    current: typeof em.current === 'number' ? em.current : null
                });
            }
            const em1 = status[`em1:${i}`];
            if (em1) addEm1Channel(i, em1);
        }
        return {emChannels, em1Channels};
    }

    @Component.NoAudit
    @Component.Expose('GetStatusTimeline', {
        params: DeviceGetStatusTimelineParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (params) => params?.shellyID)
    async getStatusTimeline(
        params: DeviceGetStatusTimelineParamsSchemaDto,
        sender: Caller
    ) {
        const range = await resolveStatusRange(params);
        if (range.internalIds.length === 0) {
            return emptyStatusRangeResponse(range);
        }
        // Let errors propagate — a DB outage must surface, not read as "no data".
        const organizationId = sender.getOrganizationId() ?? null;
        const res = range.energy
            ? {
                  rows: await readStatusFieldEnergyTimeline(
                      organizationId,
                      range,
                      range.energy
                  )
              }
            : await PostgresProvider.callMethod('device.fn_status_timeline', {
                  p_organization_id: organizationId,
                  p_device_ids: range.internalIds,
                  p_field: range.field,
                  p_from: range.fromDate.toISOString(),
                  p_to: range.toDate.toISOString()
              });
        const data = (res?.rows || []).map((r: any) => ({
            ts: r.ts,
            value: r.value != null ? +r.value : null,
            prevValue: r.prev_value != null ? +r.prev_value : null
        }));
        return {
            shellyID: range.shellyID,
            field: range.field,
            data,
            from: range.fromDate.toISOString(),
            to: range.toDate.toISOString()
        };
    }

    @Component.NoAudit
    @Component.Expose('GetStatusHistory', {
        params: DeviceGetStatusHistoryParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (params) => params?.shellyID)
    async getStatusHistory(
        params: DeviceGetStatusHistoryParamsSchemaDto,
        sender: Caller
    ) {
        const range = await resolveStatusRange(params);
        if (range.internalIds.length === 0) {
            return emptyStatusRangeResponse(range);
        }
        // Let errors propagate — a DB outage must surface, not read as "no data".
        const organizationId = sender.getOrganizationId() ?? null;
        const res = range.energy
            ? {
                  rows: await readStatusFieldEnergyChart(
                      organizationId,
                      range,
                      range.energy
                  )
              }
            : await PostgresProvider.callMethod('device.fn_status_chart', {
                  p_organization_id: organizationId,
                  p_device_ids: range.internalIds,
                  p_field: range.field,
                  p_from: range.fromDate.toISOString(),
                  p_to: range.toDate.toISOString(),
                  p_granularity: 'hour'
              });
        // Aggregate across device IDs: average the avg, min of mins, max of maxes.
        // A single shellyID can resolve to multiple internal IDs (e.g. after migration),
        // which would produce interleaved duplicate bucket rows without this step.
        const bucketMap = new Map<
            string,
            {
                sumAvg: number;
                count: number;
                min: number | null;
                max: number | null;
            }
        >();
        for (const r of res?.rows || []) {
            const key =
                r.bucket instanceof Date
                    ? r.bucket.toISOString()
                    : String(r.bucket);
            const avg = r.avg_val != null ? +r.avg_val : null;
            const min = r.min_val != null ? +r.min_val : null;
            const max = r.max_val != null ? +r.max_val : null;
            const entry = bucketMap.get(key);
            if (!entry) {
                bucketMap.set(key, {
                    sumAvg: avg ?? 0,
                    count: avg != null ? 1 : 0,
                    min,
                    max
                });
            } else {
                if (avg != null) {
                    entry.sumAvg += avg;
                    entry.count++;
                }
                if (min != null)
                    entry.min =
                        entry.min != null ? Math.min(entry.min, min) : min;
                if (max != null)
                    entry.max =
                        entry.max != null ? Math.max(entry.max, max) : max;
            }
        }
        const data = Array.from(bucketMap.entries())
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([bucket, agg]) => ({
                bucket,
                avgVal: agg.count > 0 ? agg.sumAvg / agg.count : null,
                minVal: agg.min,
                maxVal: agg.max
            }));
        return {
            shellyID: range.shellyID,
            field: range.field,
            data,
            from: range.fromDate.toISOString(),
            to: range.toDate.toISOString()
        };
    }

    protected override getDefaultConfig() {
        return {};
    }

    /** Returns null when permission resolution fails — caller emits empty list. */
    private async loadAccessibleDevices(
        sender: Caller,
        filters: Record<string, unknown> | undefined,
        hasFilters: boolean,
        scope?: ReadonlySet<string>
    ): Promise<AbstractDevice[] | null> {
        const username = sender.getUser()?.username;
        // Versioned key — bypasses stale entries on any mutation.
        const orgId = sender.getOrganizationId() ?? '';
        const cacheKey = username
            ? `${username}|${orgId}|${this.identityAccess.getOrganizationAccessVersion(orgId)}|${DeviceCollector.getCollectorVersion()}`
            : '__nocache__';
        const cache = readyDeviceListCache().filteredDevices();
        const cacheable = !hasFilters && !scope;

        if (cacheable) {
            const cached = cache.get(cacheKey);
            if (cached) return cached;
        }

        // Hide retired (soft-deleted) devices from every fleet list. They stay in
        // the collector while reporting, so this is the chokepoint that hides them.
        let devices: AbstractDevice[] = excludeRetired(
            physicalCandidates(scope)
        );
        if (hasFilters && filters) {
            // Group, location and tag live on the org tables, not the device, so
            // they have to be read before the filter can answer. Only when asked.
            const memberships = filtersNeedMemberships(filters)
                ? await buildDeviceMembershipIndex(
                      sender.getOrganizationId(),
                      devices.map((device) => device.shellyID)
                  )
                : undefined;
            // Kinds are on the org tables too — same rule, read only when asked.
            const kinds = filtersNeedKinds(filters)
                ? await listDeviceKinds(
                      devices.map((device) => device.shellyID),
                      sender.getOrganizationId()
                  )
                : undefined;
            devices = applyFilters(devices, filters, memberships, kinds);
        }

        // Only provider support sees DeviceCollector unfiltered. Org admin must
        // pass through filterAccessibleDevices so cross-org devices are
        // dropped via the per-org device-id set.
        if (!this.identityAccess.canCrossOrganizationBoundary(sender)) {
            try {
                const accessibleSet = await sender.filterAccessibleDevices(
                    devices.map((d) => d.shellyID)
                );
                devices = devices.filter((d) => accessibleSet.has(d.shellyID));
            } catch (e) {
                this.deviceLogger.error('filterAccessibleDevices failed', {
                    err: e
                });
                return null;
            }
        }

        if (cacheable && username) {
            cache.set(cacheKey, devices);
        }
        return devices;
    }

    /** Every row the caller may see, in the one device-list order. */
    private async loadOrderedDeviceListEntries(
        sender: Caller,
        query: {
            filters: Record<string, unknown> | undefined;
            scope: ReadonlySet<string> | undefined;
        }
    ): Promise<DeviceListEntry[] | null> {
        const {filters, scope} = query;
        const hasFilters = isNonEmptyFilters(filters);
        const devices = await this.loadAccessibleDevices(
            sender,
            filters,
            hasFilters,
            scope
        );
        if (devices === null) return null;
        const [virtualDevices, bluetoothDevices] = await Promise.all([
            loadAccessibleVirtualDevices(sender, filters, hasFilters, scope),
            loadAccessibleBluetoothDevices(
                this.identityAccess,
                sender,
                filters,
                hasFilters,
                scope
            )
        ]);
        return orderDeviceList<DeviceListEntry>(
            [
                ...devices.map((device) => ({
                    kind: 'physical' as const,
                    device
                })),
                ...virtualDevices.map((device) => ({
                    kind: 'virtual' as const,
                    device
                })),
                ...bluetoothDevices.map((device) => ({
                    kind: 'bluetooth' as const,
                    device
                }))
            ],
            deviceListEntryPosition
        );
    }
}
