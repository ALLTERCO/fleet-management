import {Injectable} from '@nestjs/common';

import {isDevMode} from '../../../../platform/config/devMode';
import * as postgres from '../../../../platform/database/PostgresProvider';
import {ObservabilityRecorder} from '../../../../platform/observability/services/observabilityRecorder.service';
import {
    type OrgSignal,
    onAnyOrg,
    publishOrg
} from '../../../../platform/redis/services/redisOrgSignals.service';
import {BoundedMap} from '../../../../platform/shared/services/boundedMap';
import {fireAndForget} from '../../../../platform/shared/services/fireAndForget';
import {getLogger} from '../../../../platform/shared/services/logging/logger';
import {setDeviceTenantResolver} from '../../../../platform/shared/services/logScope';
import {RollingMaxWindow} from '../../../../platform/shared/services/rollingMaxWindow';
import {formatError} from '../../../../platform/shared/utils/formatError';
import {
    isSingleOrganizationInstall,
    logAuthorityOf,
    logReach,
    receivesEveryTenantEvent
} from '../../../identity-access/application/services/authz/crossOrg';
import {invalidateAuthzTenantCache} from '../../../identity-access/application/services/authz/invalidation';
import {identityAccess} from '../../../identity-access/public/facade/identityAccess.facade';
import {AnomalyMetric} from './device/AnomalyMetric';
import {
    type DeviceGroup,
    deviceGroupCacheSize,
    forgetDeviceGroups,
    forgetOrganizationDeviceGroups,
    hasOrganizationDeviceGroups,
    noteDeviceGroupsChanged,
    noteDeviceGroupVersionChange,
    readDeviceGroups
} from './deviceGroupLookup';
import {DeviceOrgIndex} from './devicesOrgIndex.service';
import {getDeviceOrg} from './ports/deviceOrgIndex.slot';
import {readyEventDistributor} from './ports/eventDistributor.slot';
import {
    closeDeviceSession,
    enqueueDeviceObservation,
    enqueueResourceObservation,
    hasPluginMetadataHandlers,
    invalidateBluetoothStatusRoutes,
    invalidateBluetoothStatusRoutesForGateway,
    invalidateLocalBluetoothStatusRoutes,
    invalidateLocalBluetoothStatusRoutesForGateway,
    invalidateVirtualProjectionRoutes,
    isEventJournalStarted,
    notifyPluginEvent,
    scheduleOrganizationRuleEvaluation,
    sendPluginMetadata,
    shouldJournalDeviceEvent
} from './ports/events.slot';

import type {Caller} from '../../../../platform/rpc/Caller';
import type {json_rpc_event} from '../../../../platform/rpc/types';
import type {LogAuthority} from '../../../identity-access/public/types/identityAccess.logAuthority.types';
import type {event_data_t} from '../../public/types/devices.eventData.types';
import type {ReportAnomalyPayload} from '../../public/types/devices.eventDistributor.types';
import type AbstractDevice from './AbstractDevice';

/** Which devices an access change touched. No ids means the whole org. */
export interface OrganizationAccessChange {
    orgId: string;
    externalIds?: readonly string[];
}

type split_rule_t = [string, string]; // [core, component]
type options_t = {
    allow: split_rule_t[];
    deny: split_rule_t[];
    shellyIDs: Set<string>;
    /** Subscriber-declared dot-paths. Undefined = no filter (today's
     *  behavior). Empty array means the caller declared a filter that
     *  matches nothing; we still treat that as "no filter" so a typo
     *  doesn't silently mute a dashboard. */
    paths?: string[];
};

interface Listener {
    sender: Caller;
    options: options_t;
    cb: event_callback_t;
    eventName: string;
    /** Tenant bucket; null for trusted and cross-tenant senders. */
    tenantKey: string | null;
    /** What the tenant-wide answer below was derived from. */
    shapeVersion: number;
    /** Reads every device of its tenant, so no per-device check is needed. */
    tenantWide: boolean;
    /** What the log answer below was derived from. */
    logShapeVersion: number;
    /** What it may read of the server log (logAuthorityOf). */
    logAuthority: LogAuthority;
}

// The listeners of one event inside one tenant bucket. Path-filtered
// listeners are also indexed by the top level of each declared path (the part
// before the first '.', e.g. "switch:0" in "switch:0.output"), so an event with
// field-level changedPaths visits O(matching) listeners, not all of them.
class ListenerSet {
    readonly ids = new Set<callback_id>();
    readonly #unfiltered = new Set<callback_id>();
    readonly #byTopLevel = new Map<string, Set<callback_id>>();

    add(id: callback_id, paths: string[] | undefined): void {
        this.ids.add(id);
        if (!paths) {
            this.#unfiltered.add(id);
            return;
        }
        for (const p of paths) {
            const top = pathTopLevel(p);
            let s = this.#byTopLevel.get(top);
            if (!s) {
                s = new Set();
                this.#byTopLevel.set(top, s);
            }
            s.add(id);
        }
    }

    remove(id: callback_id, paths: string[] | undefined): void {
        this.ids.delete(id);
        if (!paths) {
            this.#unfiltered.delete(id);
            return;
        }
        for (const p of paths) {
            const top = pathTopLevel(p);
            const s = this.#byTopLevel.get(top);
            if (!s) continue;
            s.delete(id);
            if (s.size === 0) this.#byTopLevel.delete(top);
        }
    }

    /** A copy: callbacks may remove listeners while the event is delivered. */
    candidates(changedPaths: readonly string[] | undefined): callback_id[] {
        if (changedPaths === undefined) return Array.from(this.ids);
        const out = new Set<callback_id>(this.#unfiltered);
        const changedTops = new Set<string>();
        for (const c of changedPaths) changedTops.add(pathTopLevel(c));
        for (const top of changedTops) {
            const s = this.#byTopLevel.get(top);
            if (s) for (const id of s) out.add(id);
        }
        return Array.from(out);
    }
}

// Per event name: the cross-tenant listeners, and the rest grouped by tenant.
// An event for tenant A visits A's bucket and the cross-tenant set, so another
// tenant's listener is never reached, and cannot be by construction.
class EventListeners {
    readonly crossTenant = new ListenerSet();
    readonly byTenant = new Map<string, ListenerSet>();

    bucket(tenantKey: string | null, create: boolean): ListenerSet | undefined {
        if (tenantKey === null) return this.crossTenant;
        let set = this.byTenant.get(tenantKey);
        if (!set && create) {
            set = new ListenerSet();
            this.byTenant.set(tenantKey, set);
        }
        return set;
    }

    get isEmpty(): boolean {
        return this.crossTenant.ids.size === 0 && this.byTenant.size === 0;
    }
}

function pathTopLevel(path: string): string {
    const dot = path.indexOf('.');
    return dot === -1 ? path : path.slice(0, dot);
}

/**
 * Type Aliases:
 * Aliasing doesn’t actually create a new type - it creates a new name to refer to that type.
 * Aliasing a primitive is not terribly useful, though it can be used as a form of documentation.
 */
type callback_id = number; // type alias
type event_callback_t = <T extends json_rpc_event>(
    event: T,
    eventData: event_data_t
) => void;

export {getDeviceOrg};

export type DeviceInventorySource = 'physical' | 'virtual' | 'bluetooth';
type DeviceInventoryMethod =
    | 'Device.Created'
    | 'Device.Updated'
    | 'Device.Deleted';

export interface DeviceInventoryEventInput {
    externalId: string;
    source: DeviceInventorySource;
    orgId: string;
    gatewayExternalId?: string;
    /** BLU only: other gateways whose cached status routes the change made
     *  wrong (the gateway that lost the primary, or linked gateways when the
     *  routed details changed). */
    staleRouteGatewayExternalIds?: readonly string[];
}

export interface DeviceRelationshipChangedInput {
    externalId?: string;
    orgId: string;
    reason: string;
}

export interface BluetoothInventoryChanges {
    version: number;
    /** null means the bounded history cannot prove the exact changed rows. */
    externalIds: string[] | null;
}

interface BluetoothRouteChange {
    orgId: string;
    gatewayExternalId?: string;
    externalIds: Set<string>;
}

interface BluetoothInventoryChange extends BluetoothRouteChange {
    /** Other gateway -> the changed devices that made its routes wrong. */
    staleRoutes: Map<string, Set<string>>;
}

/** One server log line: its wire form and who it is about. */
export interface ConsoleLogEntry {
    wire: object;
    tenantId?: string;
    /** Made for its tenant to read (writeTenantSafe); any other line is detail. */
    tenantSafe?: boolean;
    /** Set on safe lines only: the device a device-limited reader must read. */
    deviceId?: string;
}

interface RoutedLogLine {
    wire: object;
    /** Position in the flush; keeps merged lines in the order they were logged. */
    index: number;
    tenantId: string | undefined;
    safe: boolean;
    deviceId: string | undefined;
}

interface LogBatch {
    event: json_rpc_event;
    data: event_data_t;
}

// The lines of one tenant bucket, split once per flush.
interface TenantLines {
    all: RoutedLogLine[];
    safe: RoutedLogLine[];
}

/** What EventDistributor offers its takers. */
export interface EventDistributorContract
    extends Pick<
        EventDistributor,
        | 'invalidateOrganizationInventory'
        | 'invalidateOrganizationAccess'
        | 'bindDevicesToOrganization'
        | 'unbindDeviceFromOrganization'
        | 'publishDeviceSessionClose'
        | 'publishDeviceOrgBinding'
        | 'invalidateGroupMembership'
        | 'subscribeToOrgSignals'
        | 'listenerIndexSize'
        | 'hasLocalOrgPresence'
        | 'loadDeviceOrgMap'
        | 'setDeviceOrg'
        | 'clearDeviceOrg'
        | 'addEventListener'
        | 'removeEventListener'
        | 'removeAllForSender'
        | 'processAndNotifyAll'
        | 'emitGroupCreated'
        | 'emitGroupUpdated'
        | 'emitGroupDeleted'
        | 'emitGroupMembersAdded'
        | 'emitGroupMembersRemoved'
        | 'emitReportAnomaly'
        | 'emitReportProgress'
        | 'emitReportReady'
        | 'emitLocationCreated'
        | 'emitLocationUpdated'
        | 'emitLocationDeleted'
        | 'emitOrganizationProfileUpdated'
        | 'emitCertificateCreated'
        | 'emitCertificateUpdated'
        | 'emitCertificateDeleted'
        | 'emitCredentialChanged'
        | 'emitPersonaCreated'
        | 'emitPersonaUpdated'
        | 'emitPersonaDeleted'
        | 'emitUserGroupCreated'
        | 'emitUserGroupUpdated'
        | 'emitUserGroupDeleted'
        | 'emitUserGroupMembersAdded'
        | 'emitUserGroupMembersRemoved'
        | 'emitUserCreated'
        | 'emitUserUpdated'
        | 'emitUserDeleted'
        | 'getBluetoothInventoryVersion'
        | 'getBluetoothInventoryChanges'
        | 'getBluetoothGatewayInventoryVersion'
        | 'emitDeviceCreated'
        | 'emitDeviceUpdated'
        | 'emitDeviceDeleted'
        | 'batchBluetoothInventoryChanges'
        | 'emitDeviceRelationshipChanged'
        | 'emitDashboardCreated'
        | 'emitDashboardUpdated'
        | 'emitDashboardDeleted'
        | 'emitDashboardItemsChanged'
        | 'emitDashboardSettingsChanged'
        | 'emitDashboardOrderChanged'
        | 'emitLocationAssignmentSet'
        | 'emitLocationAssignmentRemoved'
        | 'emitLocationAssignmentsSet'
        | 'emitTagCreated'
        | 'emitTagUpdated'
        | 'emitTagDeleted'
        | 'emitTagAssigned'
        | 'emitTagUnassigned'
        | 'emitVariablesChanged'
        | 'passesOptionFilters'
        | 'notifyAll'
        | 'resetTenantCountForTests'
        | 'notifyConsoleLogBatch'
    > {}

@Injectable()
export class EventDistributor implements EventDistributorContract {
    private next_callback_id = 1;

    /** Key of the bucket for senders that belong to no tenant. */
    private readonly NO_TENANT = '';

    private readonly callback_ids = new Map<number, Listener>();

    private readonly sender_callbacks = new Map<Caller, Set<number>>(); // inverse index for fast removeAllForSender

    private readonly events = new Map<string, EventListeners>();

    private readonly logger = getLogger('event-model');

    // Rolling-window peaks (idempotent peek) so /health/full + GetTopology
    // don't fight over reset-on-read state.
    private readonly BROADCAST_PEAK_WINDOW_MS = 60_000;

    private readonly broadcastMs = new RollingMaxWindow(
        this.BROADCAST_PEAK_WINDOW_MS
    );

    private readonly serializeMs = new RollingMaxWindow(
        this.BROADCAST_PEAK_WINDOW_MS
    );

    private broadcastLastMs = 0;

    private lastSerializeMs = 0;

    // The shellyID → orgId map (DeviceOrgIndex) is filled at startup and on
    // WaitingRoom approve; it keeps generateMetadata off a DB lookup.
    // Reverse index: orgId → count of local devices. Used by OrgSignals
    // receive-side to skip cache-bumps for orgs with no local presence —
    // stops cross-org signals from spending IO on this instance.
    private readonly localOrgRefCount = new Map<string, number>();

    // Bumps on any BLU inventory change so device.list can bust its BLU cache at
    // once, instead of after a blind TTL.
    private bluetoothInventoryVersion = 0;

    private readonly BLU_INVENTORY_CHANGE_HISTORY_LIMIT = 10_000;

    private readonly bluetoothInventoryVersionsByOrg = new BoundedMap<
        string,
        number
    >({
        maxSize: 50_000
    });

    private readonly bluetoothInventoryChangesByOrg = new BoundedMap<
        string,
        Array<{version: number; externalId: string | null}>
    >({maxSize: 50_000});

    private readonly bluetoothGatewayInventoryVersions = new BoundedMap<
        string,
        number
    >({
        maxSize: 50_000
    });

    // Last shared route generation this process applied or produced per gateway.
    private readonly appliedBluetoothGatewayGenerations = new BoundedMap<
        string,
        number
    >({
        maxSize: 50_000
    });

    private openBluetoothInventoryBatch: Map<
        string,
        BluetoothInventoryChange
    > | null = null;

    // Server-wide signals with no tenant data; every other unscoped event is denied
    // to tenant listeners. NotifyEvent carries only an FM component name and event.
    private readonly GLOBAL_EVENTS: ReadonlySet<string> = new Set([
        'NotifyEvent'
    ]);

    // Dev mode counts as one organization, but a dev install can hold several
    // tenants. Once a second one shows up, its tenant admins are no longer the
    // operator: an untagged raw line could be about any of them. Monotonic.
    private firstTenant: string | undefined;

    private severalTenants = false;

    constructor(
        private readonly anomalyMetric: AnomalyMetric,
        private readonly deviceOrgIndex: DeviceOrgIndex,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {
        setDeviceTenantResolver(getDeviceOrg);
        this.observabilityRecorder.registerModule('events', {
            stats: () => ({
                listeners: this.callback_ids.size,
                eventTypes: this.events.size,
                tenantBuckets: this.listenerIndexSize().tenantBuckets,
                organizationAccessVersionOrgs:
                    identityAccess.getOrganizationAccessVersionOrgCount(),
                deviceGroupMetadataVersionOrgs:
                    identityAccess.getDeviceGroupMetadataVersionOrgCount(),
                deviceOrgMapSize: this.deviceOrgIndex.byShellyId.size,
                deviceGroupsCacheSize: deviceGroupCacheSize(),
                broadcastMaxMs: this.broadcastMs.peak(),
                broadcastLastMs: this.broadcastLastMs,
                lastSerializeMs: this.lastSerializeMs,
                serializeMaxMs: this.serializeMs.peak()
            }),
            topology: {
                role: 'transform',
                cluster: 'pipeline',
                upstreams: ['registry', 'shellyEvents'],
                downstreams: ['plugins', 'pluginWorkers'],
                label: 'Events',
                description: 'Event broadcast distributor',
                route: '/monitoring/events'
            }
        });
    }

    // Device inventory, ownership, location, tag, and authorization mutations
    // invalidate access decisions without discarding unchanged device-group
    // metadata.
    private applyOrganizationAccessInvalidation(
        change: OrganizationAccessChange,
        invalidateAuthzCache: boolean
    ): void {
        invalidateVirtualProjectionRoutes(change.orgId);
        this.applyOrganizationInventoryChange(change);
        if (invalidateAuthzCache) {
            fireAndForget('invalidateAuthzTenantCache.local', () =>
                invalidateAuthzTenantCache(change.orgId)
            );
        }
    }

    // Devices were added, changed or removed with no grant or virtual binding
    // change: only membership-keyed caches and alert scope need to move.
    private applyOrganizationInventoryChange(
        change: OrganizationAccessChange
    ): void {
        // Version bump is synchronous so permission checks fail closed even while
        // the async Redis/L1 invalidation is in flight or the authz runtime is
        // unavailable.
        identityAccess.bumpOrganizationAccessVersion(change.orgId);
        this.observabilityRecorder.incrementCounter(
            'organization_access_invalidations_total'
        );
        fireAndForget('alert.scopeChanged.local', () =>
            Promise.resolve(
                scheduleOrganizationRuleEvaluation({
                    organizationId: change.orgId,
                    reason: 'scope_changed',
                    ...(change.externalIds
                        ? {externalIds: change.externalIds}
                        : {})
                })
            )
        );
    }

    // For BLU promotion and removal: the projection index and authz grants stay,
    // on this process and on peers.
    invalidateOrganizationInventory(change: OrganizationAccessChange): void {
        this.applyOrganizationInventoryChange(change);
        this.publishAccessChanged(change, 'inventory');
    }

    invalidateOrganizationAccess(orgId: string): void {
        this.applyOrganizationAccessInvalidation({orgId}, true);
        this.publishAccessChanged({orgId});
    }

    private publishAccessChanged(
        change: OrganizationAccessChange,
        accessScope?: 'inventory' | 'bind' | 'unbind' | 'disconnect'
    ): void {
        fireAndForget('publishOrg.access-changed', () =>
            publishOrg({
                kind: 'access-changed',
                orgId: change.orgId,
                ...(change.externalIds
                    ? {externalIds: [...change.externalIds]}
                    : {}),
                ...(accessScope ? {accessScope} : {})
            })
        );
    }

    // The one place an owner enters process memory. Call it after the owner is
    // stored and before the devices can announce themselves (Shelly.Connect).
    bindDevicesToOrganization(
        externalIds: readonly string[],
        organizationId: string
    ): void {
        if (externalIds.length === 0) return;
        for (const externalId of externalIds) {
            this.setDeviceOrg(externalId, organizationId);
        }
        // A bind only adds devices the org owns and changes no grant, so users'
        // permission shapes stay cached; the access version reloads membership.
        const change = {orgId: organizationId, externalIds};
        this.applyOrganizationAccessInvalidation(change, false);
        this.publishAccessChanged(change, 'bind');
    }

    // A platform release took the device away from orgId: forget the owner here and on peers.
    unbindDeviceFromOrganization(
        externalId: string,
        organizationId: string
    ): void {
        this.clearDeviceOrg(externalId);
        const change = {orgId: organizationId, externalIds: [externalId]};
        this.applyOrganizationAccessInvalidation(change, false);
        this.publishAccessChanged(change, 'unbind');
    }

    // Operator disconnect: peers close the socket they hold; ownership is unchanged.
    publishDeviceSessionClose(
        externalId: string,
        organizationId: string
    ): void {
        this.publishAccessChanged(
            {orgId: organizationId, externalIds: [externalId]},
            'disconnect'
        );
    }

    publishDeviceOrgBinding(shellyId: string, organizationId: string): void {
        this.bindDevicesToOrganization([shellyId], organizationId);
    }

    // Group definitions and memberships affect both access decisions and the
    // group names attached to device events. This is the only local path that
    // advances the device-group metadata version.
    // Pass the devices whose membership changed when known; none means the org.
    invalidateGroupMembership(
        orgId: string,
        externalIds?: readonly string[]
    ): void {
        identityAccess.bumpDeviceGroupMetadataVersion(orgId);
        noteDeviceGroupVersionChange(orgId, externalIds);
        this.observabilityRecorder.incrementCounter(
            'device_group_metadata_invalidations_total'
        );
        this.applyOrganizationAccessInvalidation({orgId, externalIds}, true);
        fireAndForget('publishOrg.groups-bumped', () =>
            publishOrg({
                kind: 'groups-bumped',
                orgId,
                ...(externalIds ? {externalIds: [...externalIds]} : {})
            })
        );
    }

    // Receive group-bump signals from peer instances and apply locally.
    // Self-instance publishes are filtered out by OrgSignals.
    async subscribeToOrgSignals(): Promise<void> {
        await onAnyOrg((signal) => {
            if (signal.kind === 'groups-bumped') {
                const change = this.peerAccessChange(signal);
                // Group metadata is local-device state. Authorization/access
                // invalidation is propagated independently by the authz cache.
                if (
                    this.hasLocalOrgPresence(signal.orgId) ||
                    hasOrganizationDeviceGroups(signal.orgId)
                ) {
                    identityAccess.bumpDeviceGroupMetadataVersion(signal.orgId);
                    noteDeviceGroupVersionChange(
                        signal.orgId,
                        change.externalIds
                    );
                    this.observabilityRecorder.incrementCounter(
                        'device_group_metadata_invalidations_total'
                    );
                }
                // Access decisions are a separate cache domain but a group
                // mutation changes both domains.
                this.applyOrganizationAccessInvalidation(change, false);
            }
            if (signal.kind === 'access-changed') {
                // Grant changes reach peers on the authz cache channel; this
                // signal carries membership changes. Apply the access fence and
                // alert reevaluation locally without publishing another signal.
                const change = this.peerAccessChange(signal);
                if (signal.accessScope === 'disconnect') {
                    for (const id of signal.externalIds ?? []) {
                        if (getDeviceOrg(id) === signal.orgId) {
                            closeDeviceSession(id, 'operator_disconnect');
                        }
                    }
                    return;
                }
                // The owner map decides which tenant gets a device's events, so
                // a move made on a peer must reach it before the next event.
                if (signal.accessScope === 'bind') {
                    for (const id of signal.externalIds ?? []) {
                        this.setDeviceOrg(id, signal.orgId);
                    }
                }
                // Only the org that lost the device clears it, so a newer bind is kept.
                if (signal.accessScope === 'unbind') {
                    for (const id of signal.externalIds ?? []) {
                        if (getDeviceOrg(id) !== signal.orgId) continue;
                        this.clearDeviceOrg(id);
                        closeDeviceSession(id, 'contested_id_released');
                    }
                }
                if (signal.accessScope === 'inventory') {
                    this.applyOrganizationInventoryChange(change);
                } else {
                    this.applyOrganizationAccessInvalidation(change, false);
                }
            }
            if (signal.kind === 'blu-inventory-changed') {
                this.applyPeerBluetoothInventoryChange(signal);
            }
        });
    }

    // Older peers send no ids, which keeps the full org re-check.
    private peerAccessChange(signal: OrgSignal): OrganizationAccessChange {
        const ids = signal.externalIds;
        return Array.isArray(ids) && ids.every((id) => typeof id === 'string')
            ? {orgId: signal.orgId, externalIds: ids}
            : {orgId: signal.orgId};
    }

    private applyPeerBluetoothInventoryChange(signal: OrgSignal): void {
        const gateway = signal.gatewayExternalId;
        const missedEarlier =
            gateway !== undefined &&
            this.missedBluetoothGatewayGeneration(
                signal.orgId,
                gateway,
                signal.gatewayGeneration
            );
        for (const externalId of this.peerChangedExternalIds(
            signal,
            missedEarlier
        )) {
            this.recordBluetoothInventoryChange(signal.orgId, externalId);
        }
        if (gateway === undefined) {
            invalidateLocalBluetoothStatusRoutes(signal.orgId);
            return;
        }
        this.bumpBluetoothGatewayInventoryVersion(signal.orgId, gateway);
        invalidateLocalBluetoothStatusRoutesForGateway(signal.orgId, gateway);
    }

    // Undefined stands for rows nobody named, which makes the BLU list reload.
    private peerChangedExternalIds(
        signal: OrgSignal,
        missedEarlier: boolean
    ): Array<string | undefined> {
        const named = Array.isArray(signal.externalIds)
            ? signal.externalIds.filter((id) => typeof id === 'string')
            : signal.externalId
              ? [signal.externalId]
              : [];
        return named.length === 0 || missedEarlier
            ? [...named, undefined]
            : named;
    }

    private tenantKeyOf(sender: Caller): string | null {
        if (receivesEveryTenantEvent(sender)) return null;
        return sender.getOrganizationId() ?? this.NO_TENANT;
    }

    /** Size of the listener index, for monitoring and leak tests. */
    listenerIndexSize(): {
        listeners: number;
        events: number;
        tenantBuckets: number;
    } {
        let tenantBuckets = 0;
        for (const e of this.events.values()) tenantBuckets += e.byTenant.size;
        return {
            listeners: this.callback_ids.size,
            events: this.events.size,
            tenantBuckets
        };
    }

    private incLocalOrg(orgId: string): void {
        this.localOrgRefCount.set(
            orgId,
            (this.localOrgRefCount.get(orgId) ?? 0) + 1
        );
    }

    // Peer group changes are skipped with no device here, so the map would go stale.
    private decLocalOrg(orgId: string): void {
        const n = (this.localOrgRefCount.get(orgId) ?? 0) - 1;
        if (n > 0) {
            this.localOrgRefCount.set(orgId, n);
            return;
        }
        this.localOrgRefCount.delete(orgId);
        forgetOrganizationDeviceGroups(orgId);
    }

    hasLocalOrgPresence(orgId: string): boolean {
        return this.localOrgRefCount.has(orgId);
    }

    async loadDeviceOrgMap(): Promise<void> {
        const rows = await postgres.listDeviceOrganizationPairs();
        this.deviceOrgIndex.byShellyId.clear();
        this.localOrgRefCount.clear();
        for (const r of rows) {
            if (r.external_id && r.organization_id) {
                this.deviceOrgIndex.byShellyId.set(
                    r.external_id,
                    r.organization_id
                );
                this.incLocalOrg(r.organization_id);
            }
        }
        this.logger.info(
            'loaded device→org map: %d entries',
            this.deviceOrgIndex.byShellyId.size
        );
    }

    setDeviceOrg(shellyId: string, organizationId: string): void {
        const prev = this.deviceOrgIndex.get(shellyId);
        if (prev === organizationId) return;
        if (prev) this.decLocalOrg(prev);
        this.deviceOrgIndex.byShellyId.set(shellyId, organizationId);
        this.incLocalOrg(organizationId);
    }

    clearDeviceOrg(shellyId: string): void {
        forgetDeviceGroups(shellyId);
        const prev = this.deviceOrgIndex.get(shellyId);
        if (!prev) return;
        this.deviceOrgIndex.byShellyId.delete(shellyId);
        this.decLocalOrg(prev);
    }

    private splitRule(rule: string): split_rule_t {
        const idx = rule.indexOf(':');
        if (idx === -1) return [rule, '*'];
        return [rule.substring(0, idx), rule.substring(idx + 1)];
    }

    private splitRules(rules: string[] | undefined): split_rule_t[] {
        if (!rules || !Array.isArray(rules)) return [];
        return rules.map(this.splitRule.bind(this));
    }

    addEventListener(
        sender: Caller,
        eventName: string,
        options: {
            allow?: string[];
            deny?: string[];
            shellyIDs?: string[];
            paths?: string[];
        },
        cb: event_callback_t
    ): callback_id {
        const callback_id = this.next_callback_id++;
        // Pre-split rules once at subscribe time (avoids string splits on every event)
        const preSplit: options_t = {
            allow: this.splitRules(options?.allow),
            deny: this.splitRules(options?.deny),
            shellyIDs: new Set(options?.shellyIDs || []),
            paths:
                Array.isArray(options?.paths) && options.paths.length > 0
                    ? options.paths
                    : undefined
        };
        const tenantKey = this.tenantKeyOf(sender);
        this.callback_ids.set(callback_id, {
            sender,
            options: preSplit,
            cb,
            eventName,
            tenantKey,
            // Never matches a real version, so the first event classifies it.
            shapeVersion: -1,
            tenantWide: false,
            logShapeVersion: -1,
            logAuthority: 'none'
        });
        let entry = this.events.get(eventName);
        if (!entry) {
            entry = new EventListeners();
            this.events.set(eventName, entry);
        }
        entry.bucket(tenantKey, true)?.add(callback_id, preSplit.paths);
        // Track sender → callback_id for fast removeAllForSender
        let senderSet = this.sender_callbacks.get(sender);
        if (!senderSet) {
            senderSet = new Set();
            this.sender_callbacks.set(sender, senderSet);
        }
        senderSet.add(callback_id);
        return callback_id;
    }

    // The listener knows its own event, so the name is only a caller hint.
    removeEventListener(callback_id: callback_id, _eventName?: string) {
        const listener = this.callback_ids.get(callback_id);
        if (!listener) return;
        this.callback_ids.delete(callback_id);
        const senderSet = this.sender_callbacks.get(listener.sender);
        if (senderSet) {
            senderSet.delete(callback_id);
            if (senderSet.size === 0)
                this.sender_callbacks.delete(listener.sender);
        }
        this.unindex(callback_id, listener);
    }

    private unindex(callback_id: callback_id, listener: Listener): void {
        const entry = this.events.get(listener.eventName);
        if (!entry) return;
        const set = entry.bucket(listener.tenantKey, false);
        set?.remove(callback_id, listener.options.paths);
        if (listener.tenantKey !== null && set?.ids.size === 0) {
            entry.byTenant.delete(listener.tenantKey);
        }
        if (entry.isEmpty) this.events.delete(listener.eventName);
    }

    removeAllForSender(sender: Caller) {
        const senderSet = this.sender_callbacks.get(sender);
        this.sender_callbacks.delete(sender);
        if (!senderSet) return;
        for (const id of senderSet) {
            const listener = this.callback_ids.get(id);
            if (!listener) continue;
            this.callback_ids.delete(id);
            this.unindex(id, listener);
        }
    }

    async processAndNotifyAll(
        event: json_rpc_event,
        eventData: event_data_t = {}
    ) {
        const device = eventData?.device;

        const journalDeviceId = device?.shellyID ?? eventData.shellyID;
        const journalOrganizationId =
            eventData.organizationId ??
            (journalDeviceId
                ? this.deviceOrgIndex.get(journalDeviceId)
                : undefined);
        if (
            journalDeviceId &&
            journalOrganizationId &&
            isEventJournalStarted() &&
            shouldJournalDeviceEvent(
                journalOrganizationId,
                journalDeviceId,
                event.method
            )
        ) {
            enqueueDeviceObservation({
                organizationId: journalOrganizationId,
                deviceId: journalDeviceId,
                eventType: event.method,
                userId: eventData.userId,
                payload: {
                    event: event.method,
                    source: 'event-distributor'
                }
            });
        }

        // just send non-device events
        if (!device) {
            return await this.notifyAll(event, eventData);
        }

        // Per-device anomaly tracking — flags chatty devices without dropping data.
        if (device.shellyID) {
            this.anomalyMetric.recordEvent(device.shellyID);
        }

        // Skip expensive metadata generation if no listeners
        // (plugins still get notified via notifyAll → PluginNotifier.notifyEvent)
        if (!this.events.has(event.method)) {
            return await this.notifyAll(event, eventData);
        }

        // send to metadata preprocessor
        try {
            // Copy rather than mutate the caller-shared input event.
            const metadata = await this.generateMetadata(eventData.device!);
            const outgoing: json_rpc_event = {
                ...event,
                params: {...event.params, metadata}
            };
            // Only send to plugin workers if any plugin has metadata handlers.
            if (hasPluginMetadataHandlers()) {
                const new_event = await sendPluginMetadata(outgoing, eventData);
                return await this.notifyAll(new_event, eventData);
            }
            return await this.notifyAll(outgoing, eventData);
        } catch (err) {
            this.logger.error(
                'failed to generate metadata err:[%s]',
                formatError(err)
            );
            return await this.notifyAll(event, eventData);
        }
    }

    private async generateMetadata(device: AbstractDevice) {
        const shellyID = device.shellyID;
        const orgId = this.deviceOrgIndex.get(shellyID);
        if (!orgId) {
            return {...device.meta, groups: []};
        }
        let groups: DeviceGroup[] = [];
        try {
            groups = await readDeviceGroups({
                organizationId: orgId,
                externalId: shellyID,
                deviceId: device.id
            });
        } catch (err) {
            this.logger.warn('group lookup failed for %s', shellyID, {err});
            this.observabilityRecorder.incrementCounter(
                'device_groups_lookup_error'
            );
        }
        return {...device.meta, groups};
    }

    // App-domain events carry organizationId so dispatch delivers only to
    // senders in the same tenant. provider support and trusted senders cross orgs.

    emitGroupCreated(id: number, name: string, orgId: string) {
        this.captureResourceLifecycle(
            orgId,
            'group',
            String(id),
            'Group.Created',
            {
                change: 'created'
            }
        );
        this.notifyAll(
            {method: 'Group.Created', params: {id, name}},
            {organizationId: orgId}
        );
    }

    emitGroupUpdated(id: number, name: string, orgId: string) {
        this.captureResourceLifecycle(
            orgId,
            'group',
            String(id),
            'Group.Updated',
            {
                change: 'updated'
            }
        );
        this.notifyAll(
            {method: 'Group.Updated', params: {id, name}},
            {organizationId: orgId}
        );
    }

    emitGroupDeleted(id: number, orgId: string) {
        this.captureResourceLifecycle(
            orgId,
            'group',
            String(id),
            'Group.Deleted',
            {
                change: 'deleted'
            }
        );
        this.notifyAll(
            {method: 'Group.Deleted', params: {id}},
            {organizationId: orgId}
        );
    }

    emitGroupMembersAdded(
        id: number,
        members: Array<{subjectType: string; subjectId: string}>,
        orgId: string
    ) {
        if (members.length === 0) return;
        this.captureResourceLifecycle(
            orgId,
            'group',
            String(id),
            'Group.MembersAdded',
            {
                change: 'members-added',
                memberCount: members.length
            }
        );
        this.notifyAll(
            {method: 'Group.MembersAdded', params: {id, members}},
            {organizationId: orgId}
        );
    }

    emitGroupMembersRemoved(
        id: number,
        members: Array<{subjectType: string; subjectId: string}>,
        orgId: string
    ) {
        if (members.length === 0) return;
        this.captureResourceLifecycle(
            orgId,
            'group',
            String(id),
            'Group.MembersRemoved',
            {change: 'members-removed', memberCount: members.length}
        );
        this.notifyAll(
            {method: 'Group.MembersRemoved', params: {id, members}},
            {organizationId: orgId}
        );
    }

    // Live anomaly push. Fired when the report run detects a threshold breach.
    // Clients subscribed to `Report.Anomaly` see a toast / inbox entry without
    // having to re-run the report or poll.
    emitReportAnomaly(orgId: string, anomaly: ReportAnomalyPayload) {
        this.notifyAll(
            {method: 'Report.Anomaly', params: {...anomaly}},
            {organizationId: orgId}
        );
    }

    // Live report progress. Job state remains durable; this gives connected
    // clients the same fields without waiting for the next poll.
    emitReportProgress(
        orgId: string | null,
        userId: string,
        payload: {
            kind: string;
            phase: string;
            jobId?: string;
            durationMs?: number;
            estimatedRows?: number;
            rowsWritten?: number;
            bytesWritten?: number;
            currentPhase?: string;
            percent?: number;
        }
    ) {
        // Provider-support cross-org calls have no organization filter, but every
        // report event remains bound to the initiating user's connected sessions.
        this.notifyAll(
            {method: 'Report.Progress', params: {...payload}},
            {...(orgId ? {organizationId: orgId} : {}), userId}
        );
    }

    // Terminal signal for a background Report.Generate job so a polling client can
    // stop polling the moment the file is ready (or failed). Carries the same
    // shape Report.GetReport returns.
    emitReportReady(
        orgId: string | null,
        userId: string,
        payload: {
            jobId: string;
            status: 'ready' | 'failed' | 'cancelled';
            downloadUrl?: string | null;
            htmlUrl?: string | null;
            artifacts?: {
                dataCsvGz?: string;
                summaryHtml?: string;
                workbookXlsx?: string;
                documentPdf?: string;
            } | null;
            bytes?: number | null;
            error?: string | null;
            errorCode?: number | null;
        }
    ) {
        this.notifyAll(
            {method: 'Report.Ready', params: {...payload}},
            {...(orgId ? {organizationId: orgId} : {}), userId}
        );
    }

    emitLocationCreated(id: number, name: string, orgId: string) {
        this.notifyAll(
            {method: 'Location.Created', params: {id, name}},
            {organizationId: orgId}
        );
    }

    emitLocationUpdated(id: number, name: string, orgId: string) {
        this.notifyAll(
            {method: 'Location.Updated', params: {id, name}},
            {organizationId: orgId}
        );
    }

    emitLocationDeleted(id: number, orgId: string) {
        this.notifyAll(
            {method: 'Location.Deleted', params: {id}},
            {organizationId: orgId}
        );
    }

    // id IS the org — scope fanout to that tenant.
    emitOrganizationProfileUpdated(id: string) {
        this.notifyAll(
            {method: 'Organization.ProfileUpdated', params: {id}},
            {organizationId: id}
        );
    }

    emitCertificateCreated(id: string, name: string, orgId: string) {
        this.notifyAll(
            {method: 'Certificate.Created', params: {id, name}},
            {organizationId: orgId}
        );
    }

    emitCertificateUpdated(id: string, orgId: string) {
        this.notifyAll(
            {method: 'Certificate.Updated', params: {id}},
            {organizationId: orgId}
        );
    }

    emitCertificateDeleted(id: string, orgId: string) {
        this.notifyAll(
            {method: 'Certificate.Deleted', params: {id}},
            {organizationId: orgId}
        );
    }

    // Per-device: the credential list is keyed by deviceId; clients refetch that row.
    emitCredentialChanged(deviceId: string, orgId: string) {
        this.notifyAll(
            {method: 'Credential.Changed', params: {deviceId}},
            {organizationId: orgId}
        );
    }

    emitPersonaCreated(id: string, name: string, orgId: string) {
        this.notifyAll(
            {method: 'Persona.Created', params: {id, name}},
            {organizationId: orgId}
        );
    }

    emitPersonaUpdated(id: string, name: string, orgId: string) {
        this.notifyAll(
            {method: 'Persona.Updated', params: {id, name}},
            {organizationId: orgId}
        );
    }

    emitPersonaDeleted(id: string, orgId: string) {
        this.notifyAll(
            {method: 'Persona.Deleted', params: {id}},
            {organizationId: orgId}
        );
    }

    emitUserGroupCreated(id: string, name: string, orgId: string) {
        this.notifyAll(
            {method: 'UserGroup.Created', params: {id, name}},
            {organizationId: orgId}
        );
    }

    emitUserGroupUpdated(id: string, name: string, orgId: string) {
        this.notifyAll(
            {method: 'UserGroup.Updated', params: {id, name}},
            {organizationId: orgId}
        );
    }

    emitUserGroupDeleted(id: string, orgId: string) {
        this.notifyAll(
            {method: 'UserGroup.Deleted', params: {id}},
            {organizationId: orgId}
        );
    }

    emitUserGroupMembersAdded(id: string, userIds: string[], orgId: string) {
        if (userIds.length === 0) return;
        this.notifyAll(
            {method: 'UserGroup.MembersAdded', params: {id, userIds}},
            {organizationId: orgId}
        );
    }

    emitUserGroupMembersRemoved(id: string, userIds: string[], orgId: string) {
        if (userIds.length === 0) return;
        this.notifyAll(
            {method: 'UserGroup.MembersRemoved', params: {id, userIds}},
            {organizationId: orgId}
        );
    }

    emitUserCreated(userId: string, orgId: string) {
        this.notifyAll(
            {method: 'User.Created', params: {userId}},
            {organizationId: orgId}
        );
    }

    emitUserUpdated(userId: string, orgId: string) {
        this.notifyAll(
            {method: 'User.Updated', params: {userId}},
            {organizationId: orgId}
        );
    }

    emitUserDeleted(userId: string, orgId: string) {
        this.notifyAll(
            {method: 'User.Deleted', params: {userId}},
            {organizationId: orgId}
        );
    }

    private recordBluetoothInventoryChange(
        orgId: string,
        externalId?: string
    ): void {
        this.bluetoothInventoryVersion++;
        const version =
            (this.bluetoothInventoryVersionsByOrg.get(orgId) ?? 0) + 1;
        this.bluetoothInventoryVersionsByOrg.set(orgId, version);
        const history = this.bluetoothInventoryChangesByOrg.get(orgId) ?? [];
        history.push({version, externalId: externalId ?? null});
        if (history.length > this.BLU_INVENTORY_CHANGE_HISTORY_LIMIT) {
            history.splice(
                0,
                history.length - this.BLU_INVENTORY_CHANGE_HISTORY_LIMIT
            );
        }
        this.bluetoothInventoryChangesByOrg.set(orgId, history);
    }

    // Pub/sub may drop a signal; a jump in the shared generation shows one was
    // missed. An older generation is still applied: Redis may have restarted.
    private missedBluetoothGatewayGeneration(
        orgId: string,
        gatewayExternalId: string,
        generation: number | undefined
    ): boolean {
        if (!Number.isSafeInteger(generation)) return false;
        const key = this.bluetoothGatewayVersionKey(orgId, gatewayExternalId);
        const last = this.appliedBluetoothGatewayGenerations.get(key);
        this.noteBluetoothGatewayGeneration(key, generation as number);
        const missed = last !== undefined && (generation as number) > last + 1;
        if (missed) {
            this.observabilityRecorder.incrementCounter(
                'blu_inventory_signal_gaps_total'
            );
        }
        return missed;
    }

    private noteBluetoothGatewayGeneration(
        key: string,
        generation: number
    ): void {
        const last = this.appliedBluetoothGatewayGenerations.get(key);
        if (last === undefined || generation > last) {
            this.appliedBluetoothGatewayGenerations.set(key, generation);
        }
    }

    private bluetoothGatewayVersionKey(
        orgId: string,
        gatewayExternalId: string
    ): string {
        return `${orgId}|${gatewayExternalId}`;
    }

    private bumpBluetoothGatewayInventoryVersion(
        orgId: string,
        gatewayExternalId: string
    ): void {
        const key = this.bluetoothGatewayVersionKey(orgId, gatewayExternalId);
        this.bluetoothGatewayInventoryVersions.set(
            key,
            (this.bluetoothGatewayInventoryVersions.get(key) ?? 0) + 1
        );
    }

    getBluetoothInventoryVersion(orgId?: string): number {
        return orgId
            ? (this.bluetoothInventoryVersionsByOrg.get(orgId) ?? 0)
            : this.bluetoothInventoryVersion;
    }

    getBluetoothInventoryChanges(
        orgId: string,
        afterVersion: number
    ): BluetoothInventoryChanges {
        const version = this.getBluetoothInventoryVersion(orgId);
        if (afterVersion === version) return {version, externalIds: []};
        const changes = (
            this.bluetoothInventoryChangesByOrg.get(orgId) ?? []
        ).filter((change) => change.version > afterVersion);
        if (
            afterVersion > version ||
            changes.length === 0 ||
            changes[0].version !== afterVersion + 1 ||
            changes.some((change) => change.externalId === null)
        ) {
            return {version, externalIds: null};
        }
        return {
            version,
            externalIds: [
                ...new Set(changes.map((change) => change.externalId as string))
            ]
        };
    }

    getBluetoothGatewayInventoryVersion(
        orgId: string,
        gatewayExternalId: string
    ): number {
        return (
            this.bluetoothGatewayInventoryVersions.get(
                this.bluetoothGatewayVersionKey(orgId, gatewayExternalId)
            ) ?? 0
        );
    }

    emitDeviceCreated(input: DeviceInventoryEventInput): void {
        this.setDeviceOrg(input.externalId, input.orgId);
        this.noteVirtualGroupChange(input);
        this.emitDeviceInventoryEvent('Device.Created', input);
    }

    emitDeviceUpdated(input: DeviceInventoryEventInput): void {
        this.noteVirtualGroupChange(input);
        this.emitDeviceInventoryEvent('Device.Updated', input);
    }

    // Virtual create or update can set groups without a group version change.
    private noteVirtualGroupChange(input: DeviceInventoryEventInput): void {
        if (input.source !== 'virtual') return;
        noteDeviceGroupsChanged(input.orgId, [input.externalId]);
    }

    emitDeviceDeleted(input: DeviceInventoryEventInput): void {
        this.clearDeviceOrg(input.externalId);
        this.emitDeviceInventoryEvent('Device.Deleted', input);
    }

    private emitDeviceInventoryEvent(
        method: DeviceInventoryMethod,
        input: DeviceInventoryEventInput
    ): void {
        this.captureResourceLifecycle(
            input.orgId,
            'device',
            input.externalId,
            method,
            {
                change: method.slice('Device.'.length).toLowerCase(),
                inventorySource: input.source
            }
        );
        if (input.source === 'bluetooth')
            this.queueBluetoothInventoryChange(input);
        this.notifyAll(
            this.deviceInventoryEvent(method, input),
            this.deviceInventoryScope(input)
        );
        this.emitDeviceRelationshipChanged({
            externalId: input.externalId,
            orgId: input.orgId,
            reason: method
        });
    }

    // Runs `emit` and then invalidates and signals each touched gateway once, so
    // a pass costs peers one gateway reload instead of one per child.
    batchBluetoothInventoryChanges(emit: () => void): void {
        if (this.openBluetoothInventoryBatch) {
            emit();
            return;
        }
        const batch = new Map<string, BluetoothInventoryChange>();
        this.openBluetoothInventoryBatch = batch;
        try {
            emit();
        } finally {
            this.openBluetoothInventoryBatch = null;
            for (const change of batch.values()) {
                this.publishBluetoothInventoryChange(change);
            }
        }
    }

    private queueBluetoothInventoryChange(
        input: DeviceInventoryEventInput
    ): void {
        this.recordBluetoothInventoryChange(input.orgId, input.externalId);
        const key = this.bluetoothGatewayVersionKey(
            input.orgId,
            input.gatewayExternalId ?? ''
        );
        const change = this.openBluetoothInventoryBatch?.get(key) ?? {
            orgId: input.orgId,
            gatewayExternalId: input.gatewayExternalId,
            externalIds: new Set<string>(),
            staleRoutes: new Map<string, Set<string>>()
        };
        change.externalIds.add(input.externalId);
        for (const gateway of input.staleRouteGatewayExternalIds ?? []) {
            const devices =
                change.staleRoutes.get(gateway) ?? new Set<string>();
            devices.add(input.externalId);
            change.staleRoutes.set(gateway, devices);
        }
        if (this.openBluetoothInventoryBatch) {
            this.openBluetoothInventoryBatch.set(key, change);
        } else {
            this.publishBluetoothInventoryChange(change);
        }
    }

    // Each other gateway whose routes went wrong gets the same per-gateway
    // refresh as the pass gateway, so peers of any version apply it.
    private publishBluetoothInventoryChange(
        change: BluetoothInventoryChange
    ): void {
        this.publishBluetoothGatewayRouteChange(change);
        for (const [gatewayExternalId, externalIds] of change.staleRoutes) {
            if (gatewayExternalId === change.gatewayExternalId) continue;
            this.publishBluetoothGatewayRouteChange({
                orgId: change.orgId,
                gatewayExternalId,
                externalIds
            });
        }
    }

    private publishBluetoothGatewayRouteChange(
        change: BluetoothRouteChange
    ): void {
        const {orgId, gatewayExternalId} = change;
        const externalIds = [...change.externalIds];
        // Older peers read only `externalId`; without it they refresh everything.
        const ids = {
            externalIds,
            ...(externalIds.length === 1 ? {externalId: externalIds[0]} : {})
        };
        if (gatewayExternalId === undefined) {
            fireAndForget('bluetoothRouteCache.invalidate', () =>
                invalidateBluetoothStatusRoutes(orgId).then(() =>
                    publishOrg({kind: 'blu-inventory-changed', orgId, ...ids})
                )
            );
            return;
        }
        this.bumpBluetoothGatewayInventoryVersion(orgId, gatewayExternalId);
        fireAndForget('bluetoothRouteCache.invalidate', () =>
            invalidateBluetoothStatusRoutesForGateway(
                orgId,
                gatewayExternalId
            ).then((gatewayGeneration) => {
                this.noteBluetoothGatewayGeneration(
                    this.bluetoothGatewayVersionKey(orgId, gatewayExternalId),
                    gatewayGeneration
                );
                return publishOrg({
                    kind: 'blu-inventory-changed',
                    orgId,
                    gatewayExternalId,
                    gatewayGeneration,
                    ...ids
                });
            })
        );
    }

    private captureResourceLifecycle(
        organizationId: string,
        resourceKind: 'device' | 'group',
        resourceId: string,
        eventType: string,
        metadata: Record<string, unknown>
    ): void {
        if (!isEventJournalStarted()) return;
        enqueueResourceObservation({
            organizationId,
            resourceKind,
            resourceId,
            eventType,
            payload: {
                event: eventType,
                source: 'event-distributor',
                ...metadata
            }
        });
    }

    private deviceInventoryEvent(
        method: DeviceInventoryMethod,
        input: DeviceInventoryEventInput
    ): json_rpc_event {
        return {
            method,
            params: {externalId: input.externalId, source: input.source}
        };
    }

    private deviceInventoryScope(
        input: DeviceInventoryEventInput
    ): event_data_t {
        return {organizationId: input.orgId};
    }

    emitDeviceRelationshipChanged(input: DeviceRelationshipChangedInput): void {
        this.notifyAll(
            {
                method: 'Device.RelationshipsChanged',
                params: {
                    reason: input.reason,
                    ...(input.externalId ? {externalId: input.externalId} : {})
                }
            },
            {organizationId: input.orgId}
        );
    }

    emitDashboardCreated(id: number, name: string, orgId: string) {
        this.notifyAll(
            {method: 'Dashboard.Created', params: {id, name}},
            {organizationId: orgId}
        );
    }

    emitDashboardUpdated(id: number, name: string, orgId: string) {
        this.notifyAll(
            {method: 'Dashboard.Updated', params: {id, name}},
            {organizationId: orgId}
        );
    }

    emitDashboardDeleted(id: number, orgId: string) {
        this.notifyAll(
            {method: 'Dashboard.Deleted', params: {id}},
            {organizationId: orgId}
        );
    }

    emitDashboardItemsChanged(id: number, orgId: string) {
        this.notifyAll(
            {method: 'Dashboard.ItemsChanged', params: {id}},
            {organizationId: orgId}
        );
    }

    emitDashboardSettingsChanged(id: number, orgId: string) {
        this.notifyAll(
            {method: 'Dashboard.SettingsChanged', params: {id}},
            {organizationId: orgId}
        );
    }

    // Per-user reorder. EventDistributor filters by org only, so we include
    // userId in the payload; non-actor tabs in the same org check it and
    // ignore events not their own.
    emitDashboardOrderChanged(userId: string, orgId: string, ids: number[]) {
        this.notifyAll(
            {method: 'Dashboard.OrderChanged', params: {userId, ids}},
            {organizationId: orgId}
        );
    }

    emitLocationAssignmentSet(
        subjectType: string,
        subjectId: string,
        locationId: number,
        orgId: string
    ) {
        this.notifyAll(
            {
                method: 'Location.AssignmentSet',
                params: {subjectType, subjectId, locationId}
            },
            {organizationId: orgId}
        );
    }

    emitLocationAssignmentRemoved(
        subjectType: string,
        subjectId: string,
        locationId: number,
        orgId: string
    ) {
        this.notifyAll(
            {
                method: 'Location.AssignmentRemoved',
                params: {subjectType, subjectId, locationId}
            },
            {organizationId: orgId}
        );
    }

    // One aggregate event for a batch assign, so N subjects broadcast one event
    // instead of N. Clients refetch the location's assignments once.
    emitLocationAssignmentsSet(locationId: number, orgId: string) {
        this.notifyAll(
            {
                method: 'Location.AssignmentsSet',
                params: {locationId}
            },
            {organizationId: orgId}
        );
    }

    emitTagCreated(id: number, key: string, name: string, orgId: string) {
        this.notifyAll(
            {method: 'Tag.Created', params: {id, key, name}},
            {organizationId: orgId}
        );
    }

    emitTagUpdated(id: number, key: string, name: string, orgId: string) {
        this.notifyAll(
            {method: 'Tag.Updated', params: {id, key, name}},
            {organizationId: orgId}
        );
    }

    emitTagDeleted(id: number, orgId: string) {
        this.notifyAll(
            {method: 'Tag.Deleted', params: {id}},
            {organizationId: orgId}
        );
    }

    emitTagAssigned(
        tagId: number,
        subjects: Array<{subjectType: string; subjectId: string}>,
        orgId: string
    ) {
        if (subjects.length === 0) return;
        this.notifyAll(
            {method: 'Tag.Assigned', params: {id: tagId, subjects}},
            {organizationId: orgId}
        );
    }

    emitTagUnassigned(
        tagId: number,
        subjects: Array<{subjectType: string; subjectId: string}>,
        orgId: string
    ) {
        if (subjects.length === 0) return;
        this.notifyAll(
            {method: 'Tag.Unassigned', params: {id: tagId, subjects}},
            {organizationId: orgId}
        );
    }

    // Downstream automations (Node-RED) listen for this event to invalidate cached
    // action-substitution values; variables are tenant data, so is the event.
    emitVariablesChanged(
        key: string,
        operation: 'set' | 'delete',
        organizationId: string
    ) {
        this.notifyAll(
            {method: 'Variables.Changed', params: {key, operation}},
            {organizationId}
        );
    }

    private matchesSplitRule(
        reasonCore: string,
        reasonComp: string,
        rule: split_rule_t
    ) {
        const ruleCore = rule[0];
        const ruleComp = rule[1];

        if (ruleCore === '*') {
            return ruleComp === '*' || reasonComp === ruleComp;
        }

        if (ruleComp === '*') {
            return reasonCore === ruleCore;
        }

        return reasonCore === ruleCore && reasonComp === ruleComp;
    }

    /** Compute and cache `eventData.serialized` on first call; subsequent
     *  calls return the cached string. Deferred from notifyAll (Phase 2.3
     *  follow-up): when every listener for an event declares `paths`, the
     *  full pre-serialized payload is never used and the stringify is pure
     *  waste. Path-filtered listeners build their own slim payload. */
    private ensureSerialized(
        event: json_rpc_event,
        eventData: event_data_t
    ): string {
        if (eventData.serialized !== undefined) return eventData.serialized;
        const t0 = performance.now();
        eventData.serialized = JSON.stringify(event);
        this.lastSerializeMs = performance.now() - t0;
        this.serializeMs.record(this.lastSerializeMs);
        // Direct telemetry on the Phase 2.3 lazy-serialize savings:
        // every increment of this counter is a JSON.stringify that DID
        // happen because an unfiltered listener consumed the payload.
        // The complementary "saved" event is implicit — when an event
        // fans out but no listener triggers ensureSerialized, this
        // counter does not increment.
        this.observabilityRecorder.incrementCounter('events_serialized');
        return eventData.serialized;
    }

    private splitEventReasons(
        reason: event_data_t['reason']
    ): split_rule_t[] | undefined {
        if (reason === undefined) return undefined;
        const reasonArr = Array.isArray(reason)
            ? reason
            : typeof reason === 'string'
              ? [reason]
              : [];
        return reasonArr.length > 0
            ? reasonArr.map(this.splitRule.bind(this))
            : undefined;
    }

    // Null means the access data is not loaded; the common listener costs no promise.
    private deviceAccessFromCache(
        sender: Caller,
        shellyID: string
    ): boolean | null {
        return sender.canAccessDeviceSync(shellyID);
    }

    private async loadDeviceAccess(
        sender: Caller,
        eventName: string,
        shellyID: string
    ): Promise<boolean> {
        try {
            return await sender.canAccessDevice(shellyID);
        } catch (error) {
            this.logger.warn(
                'canAccessDevice threw for event [%s] device [%s] — skipping listener',
                eventName,
                shellyID,
                {err: error}
            );
            return false;
        }
    }

    passesOptionFilters(
        options: options_t,
        device: AbstractDevice | undefined,
        splitReasons: split_rule_t[] | undefined
    ): boolean {
        if (device && options.shellyIDs.size > 0) {
            if (!options.shellyIDs.has(device.shellyID)) return false;
        }
        if (splitReasons === undefined) return true;
        const {allow, deny} = options;
        if (
            deny.length > 0 &&
            splitReasons.some(([rc, rcomp]) =>
                deny.some((rule) => this.matchesSplitRule(rc, rcomp, rule))
            )
        ) {
            this.observabilityRecorder.incrementCounter('events_filtered');
            return false;
        }
        if (
            allow.length > 0 &&
            !splitReasons.some(([rc, rcomp]) =>
                allow.some((rule) => this.matchesSplitRule(rc, rcomp, rule))
            )
        ) {
            this.observabilityRecorder.incrementCounter('events_filtered');
            return false;
        }
        return true;
    }

    /** Does any declared path intersect the field-level changed set?
     *  Declared paths match by full equality OR prefix (so "switch:0" picks
     *  up "switch:0.output", "switch:0.apower", etc). */
    private pathsIntersectChanges(
        declared: readonly string[],
        changed: readonly string[]
    ): boolean {
        for (const c of changed) {
            for (const d of declared) {
                if (c === d || c.startsWith(`${d}.`) || d.startsWith(`${c}.`)) {
                    return true;
                }
            }
        }
        return false;
    }

    /** Read `obj.a.b.c` for dot-path "a.b.c". Returns undefined on miss
     *  (including missing intermediate). Dots that are part of a component
     *  key (e.g. "switch:0") are preserved because we split on the first
     *  `.` only and rejoin — Shelly component keys never contain `.`. */
    private readDotPath(obj: unknown, path: string): unknown {
        const segs = path.split('.');
        let cur: any = obj;
        for (const seg of segs) {
            if (cur == null || typeof cur !== 'object') return undefined;
            cur = cur[seg];
        }
        return cur;
    }

    /** Write `value` at `obj.a.b.c`, creating intermediate objects. */
    private writeDotPath(
        obj: Record<string, any>,
        path: string,
        value: unknown
    ) {
        const segs = path.split('.');
        let cur = obj;
        for (let i = 0; i < segs.length - 1; i++) {
            const seg = segs[i];
            if (typeof cur[seg] !== 'object' || cur[seg] == null) cur[seg] = {};
            cur = cur[seg];
        }
        cur[segs[segs.length - 1]] = value;
    }

    /** Build a trimmed Shelly.Status event containing only the declared
     *  paths. Keeps `shellyID` and any metadata the dispatcher attached;
     *  rewrites `status` to a sparse object. */
    private buildPathFilteredEvent(
        event: json_rpc_event,
        paths: readonly string[]
    ): json_rpc_event {
        const status = (event.params as {status?: unknown})?.status;
        if (status == null || typeof status !== 'object') return event;
        const slim: Record<string, any> = {};
        for (const p of paths) {
            const v = this.readDotPath(status, p);
            if (v !== undefined) this.writeDotPath(slim, p, v);
        }
        // Partial: only the subscriber's declared components, so the client must
        // merge it, not prune (which would drop everything it didn't declare).
        return {
            method: event.method,
            params: {...event.params, status: slim, partial: true}
        };
    }

    // Derived from the sender's shape; recomputed when the shape is replaced or
    // cleared (authz invalidation), which is also what revokes the answer.
    private readsWholeTenant(listener: Listener): boolean {
        const version = listener.sender.getShapeVersion();
        if (version !== listener.shapeVersion) {
            listener.shapeVersion = version;
            listener.tenantWide = listener.sender.hasUnrestrictedDeviceRead();
        }
        return listener.tenantWide;
    }

    // Same cache rule, read only by Console.Log so other events pay nothing.
    private logAuthorityOfListener(listener: Listener): LogAuthority {
        const version = listener.sender.getShapeVersion();
        if (version !== listener.logShapeVersion) {
            listener.logShapeVersion = version;
            listener.logAuthority = logAuthorityOf(listener.sender);
        }
        return listener.logAuthority;
    }

    // The buckets an event may reach. The bucket also settles the tenant check,
    // so a listener of another tenant is not in any of these. Without a tenant,
    // only a later device or user check, or a declared global event, opens the rest.
    private bucketsFor(
        entry: EventListeners,
        tenantId: string | undefined,
        visitEveryTenant: boolean
    ): ListenerSet[] {
        const sets = [entry.crossTenant];
        if (tenantId !== undefined) {
            const own = entry.byTenant.get(tenantId);
            if (own) sets.push(own);
            return sets;
        }
        if (!visitEveryTenant) return sets;
        for (const set of entry.byTenant.values()) sets.push(set);
        return sets;
    }

    private async dispatchToListeners(
        entry: EventListeners,
        event: json_rpc_event,
        eventData: event_data_t,
        splitReasons: split_rule_t[] | undefined
    ): Promise<void> {
        const eventName = event.method;
        const {device, changes} = eventData;
        const changedPaths = changes?.map((c) => c.path);

        const eventUserId = eventData.userId;
        // Per-device events scope by the source device — passed either as the full
        // `device` (status/lifecycle) or as `shellyID` (entity/BTHome events that
        // don't carry the object). Without one of these the event is unscoped.
        const scopeShellyID = device?.shellyID ?? eventData.shellyID;
        const deviceTenantId =
            scopeShellyID === undefined
                ? undefined
                : this.deviceOrgIndex.get(scopeShellyID);
        const tenantId = eventData.organizationId ?? deviceTenantId;
        // A listener that reads its whole tenant needs no device check when the
        // device is known to be in the tenant the event is routed to.
        const deviceInRoutedTenant =
            scopeShellyID !== undefined &&
            tenantId !== undefined &&
            deviceTenantId === tenantId;
        // Counted once per event; a write per denied listener is slow at thousands.
        let deniedListeners = 0;
        const sets = this.bucketsFor(
            entry,
            tenantId,
            scopeShellyID !== undefined ||
                eventUserId !== undefined ||
                this.GLOBAL_EVENTS.has(eventName)
        );
        for (const set of sets) {
            const candidates = set.candidates(changedPaths);
            if (changedPaths !== undefined) {
                // Telemetry on how much work the reverse path index saved us.
                this.observabilityRecorder.incrementCounter(
                    'events_path_dispatch_candidates',
                    candidates.length
                );
                const skipped = set.ids.size - candidates.length;
                if (skipped > 0) {
                    this.observabilityRecorder.incrementCounter(
                        'events_path_dispatch_skipped',
                        skipped
                    );
                }
            }
            for (const callback_id of candidates) {
                const listener = this.callback_ids.get(callback_id);
                if (!listener) continue;
                const {sender, options, cb} = listener;
                const crossTenant = listener.tenantKey === null;

                if (
                    eventUserId !== undefined &&
                    sender.getUserId() !== eventUserId
                ) {
                    continue;
                }
                if (
                    scopeShellyID !== undefined &&
                    !crossTenant &&
                    !(deviceInRoutedTenant && this.readsWholeTenant(listener))
                ) {
                    const cached = this.deviceAccessFromCache(
                        sender,
                        scopeShellyID
                    );
                    const allowed =
                        cached ??
                        (await this.loadDeviceAccess(
                            sender,
                            eventName,
                            scopeShellyID
                        ));
                    if (!allowed) {
                        deniedListeners++;
                        continue;
                    }
                }
                if (!this.passesOptionFilters(options, device, splitReasons))
                    continue;

                // Subscriber-declared dot-path filter. Skip the listener when
                // we have field-level diff info AND none of their declared
                // paths intersect what changed. When changedPaths is absent
                // (events that don't carry diff info), fall through to the
                // value extraction below so declared paths still trim payload.
                if (options.paths) {
                    if (
                        changedPaths !== undefined &&
                        !this.pathsIntersectChanges(options.paths, changedPaths)
                    ) {
                        this.observabilityRecorder.incrementCounter(
                            'events_path_filtered'
                        );
                        continue;
                    }
                    if (typeof cb === 'function') {
                        // Build a per-listener trimmed event. Clear `serialized`
                        // so the cb's JSON.stringify falls back to the slim
                        // payload instead of the full pre-serialized version.
                        const trimmed = this.buildPathFilteredEvent(
                            event,
                            options.paths
                        );
                        const trimmedData: event_data_t = {
                            ...eventData,
                            serialized: undefined
                        };
                        cb(trimmed, trimmedData);
                    }
                    continue;
                }

                if (typeof cb === 'function') {
                    // Trigger lazy serialize on the first unfiltered listener;
                    // subsequent ones in the same event reuse the cached
                    // eventData.serialized. When zero unfiltered listeners
                    // survive permission + option filters, the stringify is
                    // skipped entirely.
                    this.ensureSerialized(event, eventData);
                    this.logger.debug(
                        'notifyAll - sending event:[%s] to listener:[%d]',
                        eventName,
                        callback_id
                    );
                    cb(event, eventData);
                }
            }
        }
        if (deniedListeners > 0) {
            this.observabilityRecorder.incrementCounter(
                'events_permission_denied',
                deniedListeners
            );
        }
    }

    private recordBroadcastTime(eventName: string, t0: number): void {
        const elapsed = performance.now() - t0;
        this.broadcastLastMs = elapsed;
        this.broadcastMs.record(elapsed);
        if (this.observabilityRecorder.getLevel() >= 2) {
            this.observabilityRecorder.recordRpcTiming(
                `event:${eventName}`,
                elapsed
            );
        }
    }

    async notifyAll(event: json_rpc_event, eventData: event_data_t) {
        const broadcastT0 = performance.now();
        this.observabilityRecorder.incrementCounter('events_broadcast');
        const eventName = event.method;
        if (eventName !== 'Console.Log') {
            notifyPluginEvent(event, eventData);
        }

        const entry = this.events.get(eventName);
        if (!entry) {
            this.recordBroadcastTime(eventName, broadcastT0);
            return;
        }

        // Serialization is now lazy — ensureSerialized() fires inside
        // dispatchToListeners only when an unfiltered listener actually
        // consumes the full payload. Saves a JSON.stringify per event
        // when every listener has declared `paths` and only consumes
        // its own slim trimmed payload.
        const splitReasons = this.splitEventReasons(eventData.reason);
        await this.dispatchToListeners(entry, event, eventData, splitReasons);
        this.recordBroadcastTime(eventName, broadcastT0);
    }

    private routeConsoleLogLines(
        lines: readonly ConsoleLogEntry[]
    ): RoutedLogLine[] {
        return lines.map(({wire, tenantId, tenantSafe, deviceId}, index) => ({
            wire,
            index,
            tenantId,
            safe: tenantSafe === true,
            deviceId: tenantSafe === true ? deviceId : undefined
        }));
    }

    // Built once and shared by every listener that sees the same lines.
    private logBatch(method: string, wires: readonly object[]): LogBatch {
        const batch: LogBatch = {
            event: {method, params: {batch: wires}},
            data: {}
        };
        this.ensureSerialized(batch.event, batch.data);
        return batch;
    }

    // Two lists of one flush, each in logged order, merged in logged order.
    private mergeByIndex(
        a: readonly RoutedLogLine[],
        b: readonly RoutedLogLine[]
    ): RoutedLogLine[] {
        if (a.length === 0) return b.slice();
        if (b.length === 0) return a.slice();
        const out: RoutedLogLine[] = [];
        let i = 0;
        let j = 0;
        while (i < a.length || j < b.length) {
            const takeA =
                j >= b.length || (i < a.length && a[i].index < b[j].index);
            out.push(takeA ? a[i++] : b[j++]);
        }
        return out;
    }

    // A device-limited reader gets a safe line only when it reads the line's device.
    // A promise only when the access data is not loaded.
    private readsLineDevice(
        sender: Caller,
        line: RoutedLogLine,
        answers: Map<string, boolean | Promise<boolean>>
    ): boolean | Promise<boolean> {
        const device = line.deviceId;
        if (device === undefined) return false;
        const known = answers.get(device);
        if (known !== undefined) return known;
        const cached = this.deviceAccessFromCache(sender, device);
        const answer =
            cached ?? this.loadDeviceAccess(sender, 'Console.Log', device);
        answers.set(device, answer);
        return answer;
    }

    private splitByTenant(routed: readonly RoutedLogLine[]): {
        byTenant: Map<string, TenantLines>;
        untagged: RoutedLogLine[];
    } {
        const byTenant = new Map<string, TenantLines>();
        const untagged: RoutedLogLine[] = [];
        for (const line of routed) {
            if (line.tenantId === undefined) {
                untagged.push(line);
                continue;
            }
            let group = byTenant.get(line.tenantId);
            if (!group) {
                group = {all: [], safe: []};
                byTenant.set(line.tenantId, group);
            }
            group.all.push(line);
            if (line.safe) group.safe.push(line);
        }
        return {byTenant, untagged};
    }

    private noteTenant(tenantId: string): void {
        if (this.severalTenants || tenantId === this.NO_TENANT) return;
        if (this.firstTenant === undefined) this.firstTenant = tenantId;
        else if (tenantId !== this.firstTenant) this.severalTenants = true;
    }

    private tenantAdminsOperate(): boolean {
        if (!isSingleOrganizationInstall()) return false;
        if (!isDevMode()) return true;
        if (this.localOrgRefCount.size > 1) this.severalTenants = true;
        return !this.severalTenants;
    }

    resetTenantCountForTests(): void {
        this.firstTenant = undefined;
        this.severalTenants = false;
    }

    // One Console.Log event per listener per flush. What a listener gets is
    // logReach (crossOrg.ts), the rule canViewServerLogs reads too: every line;
    // its tenant's lines plus untagged ones; its tenant's safe lines; or the safe
    // lines of devices it reads. No tenant listener gets another tenant's line.
    private async deliverConsoleLogBatch(
        target: {method: string; entry: EventListeners},
        routed: readonly RoutedLogLine[]
    ): Promise<void> {
        const {method, entry} = target;
        const crossTenantIds = entry.crossTenant.candidates(undefined);
        if (crossTenantIds.length > 0) {
            const everyLine = this.logBatch(
                method,
                routed.map((l) => l.wire)
            );
            for (const id of crossTenantIds) {
                this.callback_ids.get(id)?.cb(everyLine.event, everyLine.data);
            }
        }
        if (entry.byTenant.size === 0) return;

        const {byTenant, untagged} = this.splitByTenant(routed);
        for (const tenantId of byTenant.keys()) this.noteTenant(tenantId);
        for (const tenantId of entry.byTenant.keys()) this.noteTenant(tenantId);
        // Read config once per flush.
        const singleOrg = this.tenantAdminsOperate();
        for (const [tenantKey, set] of entry.byTenant) {
            const own = byTenant.get(tenantKey) ?? {all: [], safe: []};
            if (own.all.length === 0 && untagged.length === 0) continue;
            let tenantAll: LogBatch | undefined;
            let tenantSafe: LogBatch | undefined;
            for (const id of set.candidates(undefined)) {
                const listener = this.callback_ids.get(id);
                if (!listener) continue;
                const reach = logReach(
                    this.logAuthorityOfListener(listener),
                    singleOrg
                );
                if (reach === 'tenant-all') {
                    tenantAll ??= this.logBatch(
                        method,
                        this.mergeByIndex(own.all, untagged).map((l) => l.wire)
                    );
                    listener.cb(tenantAll.event, tenantAll.data);
                } else if (reach === 'tenant-safe' && own.safe.length > 0) {
                    tenantSafe ??= this.logBatch(
                        method,
                        own.safe.map((l) => l.wire)
                    );
                    listener.cb(tenantSafe.event, tenantSafe.data);
                } else if (reach === 'device-safe' && own.safe.length > 0) {
                    const answers = new Map<
                        string,
                        boolean | Promise<boolean>
                    >();
                    const visible: object[] = [];
                    for (const line of own.safe) {
                        // Awaited only when the access data is not loaded.
                        const read = this.readsLineDevice(
                            listener.sender,
                            line,
                            answers
                        );
                        if (typeof read === 'boolean' ? read : await read) {
                            visible.push(line.wire);
                        }
                    }
                    if (visible.length > 0 && this.callback_ids.has(id)) {
                        const batch = this.logBatch(method, visible);
                        listener.cb(batch.event, batch.data);
                    }
                }
            }
        }
    }

    // `event` names the event; each listener gets its batch narrowed to the
    // lines it may read.
    async notifyConsoleLogBatch(
        event: json_rpc_event,
        lines: readonly ConsoleLogEntry[]
    ): Promise<void> {
        if (lines.length === 0) return;
        const {method} = event;
        const broadcastT0 = performance.now();
        this.observabilityRecorder.incrementCounter('events_broadcast');
        const entry = this.events.get(method);
        if (entry) {
            await this.deliverConsoleLogBatch(
                {method, entry},
                this.routeConsoleLogLines(lines)
            );
        }
        this.recordBroadcastTime(method, broadcastT0);
    }
}

// Plain callers keep these function names; each forwards to the provider the slot holds.
export function invalidateOrganizationInventory(
    ...args: Parameters<EventDistributor['invalidateOrganizationInventory']>
): ReturnType<EventDistributor['invalidateOrganizationInventory']> {
    return readyEventDistributor().invalidateOrganizationInventory(...args);
}

export function invalidateOrganizationAccess(
    ...args: Parameters<EventDistributor['invalidateOrganizationAccess']>
): ReturnType<EventDistributor['invalidateOrganizationAccess']> {
    return readyEventDistributor().invalidateOrganizationAccess(...args);
}

export function bindDevicesToOrganization(
    ...args: Parameters<EventDistributor['bindDevicesToOrganization']>
): ReturnType<EventDistributor['bindDevicesToOrganization']> {
    return readyEventDistributor().bindDevicesToOrganization(...args);
}

export function unbindDeviceFromOrganization(
    ...args: Parameters<EventDistributor['unbindDeviceFromOrganization']>
): ReturnType<EventDistributor['unbindDeviceFromOrganization']> {
    return readyEventDistributor().unbindDeviceFromOrganization(...args);
}

export function publishDeviceSessionClose(
    ...args: Parameters<EventDistributor['publishDeviceSessionClose']>
): ReturnType<EventDistributor['publishDeviceSessionClose']> {
    return readyEventDistributor().publishDeviceSessionClose(...args);
}

export function publishDeviceOrgBinding(
    ...args: Parameters<EventDistributor['publishDeviceOrgBinding']>
): ReturnType<EventDistributor['publishDeviceOrgBinding']> {
    return readyEventDistributor().publishDeviceOrgBinding(...args);
}

export function invalidateGroupMembership(
    ...args: Parameters<EventDistributor['invalidateGroupMembership']>
): ReturnType<EventDistributor['invalidateGroupMembership']> {
    return readyEventDistributor().invalidateGroupMembership(...args);
}

export function subscribeToOrgSignals(
    ...args: Parameters<EventDistributor['subscribeToOrgSignals']>
): ReturnType<EventDistributor['subscribeToOrgSignals']> {
    return readyEventDistributor().subscribeToOrgSignals(...args);
}

export function listenerIndexSize(
    ...args: Parameters<EventDistributor['listenerIndexSize']>
): ReturnType<EventDistributor['listenerIndexSize']> {
    return readyEventDistributor().listenerIndexSize(...args);
}

export function hasLocalOrgPresence(
    ...args: Parameters<EventDistributor['hasLocalOrgPresence']>
): ReturnType<EventDistributor['hasLocalOrgPresence']> {
    return readyEventDistributor().hasLocalOrgPresence(...args);
}

export function loadDeviceOrgMap(
    ...args: Parameters<EventDistributor['loadDeviceOrgMap']>
): ReturnType<EventDistributor['loadDeviceOrgMap']> {
    return readyEventDistributor().loadDeviceOrgMap(...args);
}

export function setDeviceOrg(
    ...args: Parameters<EventDistributor['setDeviceOrg']>
): ReturnType<EventDistributor['setDeviceOrg']> {
    return readyEventDistributor().setDeviceOrg(...args);
}

export function clearDeviceOrg(
    ...args: Parameters<EventDistributor['clearDeviceOrg']>
): ReturnType<EventDistributor['clearDeviceOrg']> {
    return readyEventDistributor().clearDeviceOrg(...args);
}

export function addEventListener(
    ...args: Parameters<EventDistributor['addEventListener']>
): ReturnType<EventDistributor['addEventListener']> {
    return readyEventDistributor().addEventListener(...args);
}

export function removeEventListener(
    ...args: Parameters<EventDistributor['removeEventListener']>
): ReturnType<EventDistributor['removeEventListener']> {
    return readyEventDistributor().removeEventListener(...args);
}

export function removeAllForSender(
    ...args: Parameters<EventDistributor['removeAllForSender']>
): ReturnType<EventDistributor['removeAllForSender']> {
    return readyEventDistributor().removeAllForSender(...args);
}

export function processAndNotifyAll(
    ...args: Parameters<EventDistributor['processAndNotifyAll']>
): ReturnType<EventDistributor['processAndNotifyAll']> {
    return readyEventDistributor().processAndNotifyAll(...args);
}

export function emitGroupCreated(
    ...args: Parameters<EventDistributor['emitGroupCreated']>
): ReturnType<EventDistributor['emitGroupCreated']> {
    return readyEventDistributor().emitGroupCreated(...args);
}

export function emitGroupUpdated(
    ...args: Parameters<EventDistributor['emitGroupUpdated']>
): ReturnType<EventDistributor['emitGroupUpdated']> {
    return readyEventDistributor().emitGroupUpdated(...args);
}

export function emitGroupDeleted(
    ...args: Parameters<EventDistributor['emitGroupDeleted']>
): ReturnType<EventDistributor['emitGroupDeleted']> {
    return readyEventDistributor().emitGroupDeleted(...args);
}

export function emitGroupMembersAdded(
    ...args: Parameters<EventDistributor['emitGroupMembersAdded']>
): ReturnType<EventDistributor['emitGroupMembersAdded']> {
    return readyEventDistributor().emitGroupMembersAdded(...args);
}

export function emitGroupMembersRemoved(
    ...args: Parameters<EventDistributor['emitGroupMembersRemoved']>
): ReturnType<EventDistributor['emitGroupMembersRemoved']> {
    return readyEventDistributor().emitGroupMembersRemoved(...args);
}

export function emitReportAnomaly(
    ...args: Parameters<EventDistributor['emitReportAnomaly']>
): ReturnType<EventDistributor['emitReportAnomaly']> {
    return readyEventDistributor().emitReportAnomaly(...args);
}

export function emitReportProgress(
    ...args: Parameters<EventDistributor['emitReportProgress']>
): ReturnType<EventDistributor['emitReportProgress']> {
    return readyEventDistributor().emitReportProgress(...args);
}

export function emitReportReady(
    ...args: Parameters<EventDistributor['emitReportReady']>
): ReturnType<EventDistributor['emitReportReady']> {
    return readyEventDistributor().emitReportReady(...args);
}

export function emitLocationCreated(
    ...args: Parameters<EventDistributor['emitLocationCreated']>
): ReturnType<EventDistributor['emitLocationCreated']> {
    return readyEventDistributor().emitLocationCreated(...args);
}

export function emitLocationUpdated(
    ...args: Parameters<EventDistributor['emitLocationUpdated']>
): ReturnType<EventDistributor['emitLocationUpdated']> {
    return readyEventDistributor().emitLocationUpdated(...args);
}

export function emitLocationDeleted(
    ...args: Parameters<EventDistributor['emitLocationDeleted']>
): ReturnType<EventDistributor['emitLocationDeleted']> {
    return readyEventDistributor().emitLocationDeleted(...args);
}

export function emitOrganizationProfileUpdated(
    ...args: Parameters<EventDistributor['emitOrganizationProfileUpdated']>
): ReturnType<EventDistributor['emitOrganizationProfileUpdated']> {
    return readyEventDistributor().emitOrganizationProfileUpdated(...args);
}

export function emitCertificateCreated(
    ...args: Parameters<EventDistributor['emitCertificateCreated']>
): ReturnType<EventDistributor['emitCertificateCreated']> {
    return readyEventDistributor().emitCertificateCreated(...args);
}

export function emitCertificateUpdated(
    ...args: Parameters<EventDistributor['emitCertificateUpdated']>
): ReturnType<EventDistributor['emitCertificateUpdated']> {
    return readyEventDistributor().emitCertificateUpdated(...args);
}

export function emitCertificateDeleted(
    ...args: Parameters<EventDistributor['emitCertificateDeleted']>
): ReturnType<EventDistributor['emitCertificateDeleted']> {
    return readyEventDistributor().emitCertificateDeleted(...args);
}

export function emitCredentialChanged(
    ...args: Parameters<EventDistributor['emitCredentialChanged']>
): ReturnType<EventDistributor['emitCredentialChanged']> {
    return readyEventDistributor().emitCredentialChanged(...args);
}

export function emitPersonaCreated(
    ...args: Parameters<EventDistributor['emitPersonaCreated']>
): ReturnType<EventDistributor['emitPersonaCreated']> {
    return readyEventDistributor().emitPersonaCreated(...args);
}

export function emitPersonaUpdated(
    ...args: Parameters<EventDistributor['emitPersonaUpdated']>
): ReturnType<EventDistributor['emitPersonaUpdated']> {
    return readyEventDistributor().emitPersonaUpdated(...args);
}

export function emitPersonaDeleted(
    ...args: Parameters<EventDistributor['emitPersonaDeleted']>
): ReturnType<EventDistributor['emitPersonaDeleted']> {
    return readyEventDistributor().emitPersonaDeleted(...args);
}

export function emitUserGroupCreated(
    ...args: Parameters<EventDistributor['emitUserGroupCreated']>
): ReturnType<EventDistributor['emitUserGroupCreated']> {
    return readyEventDistributor().emitUserGroupCreated(...args);
}

export function emitUserGroupUpdated(
    ...args: Parameters<EventDistributor['emitUserGroupUpdated']>
): ReturnType<EventDistributor['emitUserGroupUpdated']> {
    return readyEventDistributor().emitUserGroupUpdated(...args);
}

export function emitUserGroupDeleted(
    ...args: Parameters<EventDistributor['emitUserGroupDeleted']>
): ReturnType<EventDistributor['emitUserGroupDeleted']> {
    return readyEventDistributor().emitUserGroupDeleted(...args);
}

export function emitUserGroupMembersAdded(
    ...args: Parameters<EventDistributor['emitUserGroupMembersAdded']>
): ReturnType<EventDistributor['emitUserGroupMembersAdded']> {
    return readyEventDistributor().emitUserGroupMembersAdded(...args);
}

export function emitUserGroupMembersRemoved(
    ...args: Parameters<EventDistributor['emitUserGroupMembersRemoved']>
): ReturnType<EventDistributor['emitUserGroupMembersRemoved']> {
    return readyEventDistributor().emitUserGroupMembersRemoved(...args);
}

export function emitUserCreated(
    ...args: Parameters<EventDistributor['emitUserCreated']>
): ReturnType<EventDistributor['emitUserCreated']> {
    return readyEventDistributor().emitUserCreated(...args);
}

export function emitUserUpdated(
    ...args: Parameters<EventDistributor['emitUserUpdated']>
): ReturnType<EventDistributor['emitUserUpdated']> {
    return readyEventDistributor().emitUserUpdated(...args);
}

export function emitUserDeleted(
    ...args: Parameters<EventDistributor['emitUserDeleted']>
): ReturnType<EventDistributor['emitUserDeleted']> {
    return readyEventDistributor().emitUserDeleted(...args);
}

export function getBluetoothInventoryVersion(
    ...args: Parameters<EventDistributor['getBluetoothInventoryVersion']>
): ReturnType<EventDistributor['getBluetoothInventoryVersion']> {
    return readyEventDistributor().getBluetoothInventoryVersion(...args);
}

export function getBluetoothInventoryChanges(
    ...args: Parameters<EventDistributor['getBluetoothInventoryChanges']>
): ReturnType<EventDistributor['getBluetoothInventoryChanges']> {
    return readyEventDistributor().getBluetoothInventoryChanges(...args);
}

export function getBluetoothGatewayInventoryVersion(
    ...args: Parameters<EventDistributor['getBluetoothGatewayInventoryVersion']>
): ReturnType<EventDistributor['getBluetoothGatewayInventoryVersion']> {
    return readyEventDistributor().getBluetoothGatewayInventoryVersion(...args);
}

export function emitDeviceCreated(
    ...args: Parameters<EventDistributor['emitDeviceCreated']>
): ReturnType<EventDistributor['emitDeviceCreated']> {
    return readyEventDistributor().emitDeviceCreated(...args);
}

export function emitDeviceUpdated(
    ...args: Parameters<EventDistributor['emitDeviceUpdated']>
): ReturnType<EventDistributor['emitDeviceUpdated']> {
    return readyEventDistributor().emitDeviceUpdated(...args);
}

export function emitDeviceDeleted(
    ...args: Parameters<EventDistributor['emitDeviceDeleted']>
): ReturnType<EventDistributor['emitDeviceDeleted']> {
    return readyEventDistributor().emitDeviceDeleted(...args);
}

export function batchBluetoothInventoryChanges(
    ...args: Parameters<EventDistributor['batchBluetoothInventoryChanges']>
): ReturnType<EventDistributor['batchBluetoothInventoryChanges']> {
    return readyEventDistributor().batchBluetoothInventoryChanges(...args);
}

export function emitDeviceRelationshipChanged(
    ...args: Parameters<EventDistributor['emitDeviceRelationshipChanged']>
): ReturnType<EventDistributor['emitDeviceRelationshipChanged']> {
    return readyEventDistributor().emitDeviceRelationshipChanged(...args);
}

export function emitDashboardCreated(
    ...args: Parameters<EventDistributor['emitDashboardCreated']>
): ReturnType<EventDistributor['emitDashboardCreated']> {
    return readyEventDistributor().emitDashboardCreated(...args);
}

export function emitDashboardUpdated(
    ...args: Parameters<EventDistributor['emitDashboardUpdated']>
): ReturnType<EventDistributor['emitDashboardUpdated']> {
    return readyEventDistributor().emitDashboardUpdated(...args);
}

export function emitDashboardDeleted(
    ...args: Parameters<EventDistributor['emitDashboardDeleted']>
): ReturnType<EventDistributor['emitDashboardDeleted']> {
    return readyEventDistributor().emitDashboardDeleted(...args);
}

export function emitDashboardItemsChanged(
    ...args: Parameters<EventDistributor['emitDashboardItemsChanged']>
): ReturnType<EventDistributor['emitDashboardItemsChanged']> {
    return readyEventDistributor().emitDashboardItemsChanged(...args);
}

export function emitDashboardSettingsChanged(
    ...args: Parameters<EventDistributor['emitDashboardSettingsChanged']>
): ReturnType<EventDistributor['emitDashboardSettingsChanged']> {
    return readyEventDistributor().emitDashboardSettingsChanged(...args);
}

export function emitDashboardOrderChanged(
    ...args: Parameters<EventDistributor['emitDashboardOrderChanged']>
): ReturnType<EventDistributor['emitDashboardOrderChanged']> {
    return readyEventDistributor().emitDashboardOrderChanged(...args);
}

export function emitLocationAssignmentSet(
    ...args: Parameters<EventDistributor['emitLocationAssignmentSet']>
): ReturnType<EventDistributor['emitLocationAssignmentSet']> {
    return readyEventDistributor().emitLocationAssignmentSet(...args);
}

export function emitLocationAssignmentRemoved(
    ...args: Parameters<EventDistributor['emitLocationAssignmentRemoved']>
): ReturnType<EventDistributor['emitLocationAssignmentRemoved']> {
    return readyEventDistributor().emitLocationAssignmentRemoved(...args);
}

export function emitLocationAssignmentsSet(
    ...args: Parameters<EventDistributor['emitLocationAssignmentsSet']>
): ReturnType<EventDistributor['emitLocationAssignmentsSet']> {
    return readyEventDistributor().emitLocationAssignmentsSet(...args);
}

export function emitTagCreated(
    ...args: Parameters<EventDistributor['emitTagCreated']>
): ReturnType<EventDistributor['emitTagCreated']> {
    return readyEventDistributor().emitTagCreated(...args);
}

export function emitTagUpdated(
    ...args: Parameters<EventDistributor['emitTagUpdated']>
): ReturnType<EventDistributor['emitTagUpdated']> {
    return readyEventDistributor().emitTagUpdated(...args);
}

export function emitTagDeleted(
    ...args: Parameters<EventDistributor['emitTagDeleted']>
): ReturnType<EventDistributor['emitTagDeleted']> {
    return readyEventDistributor().emitTagDeleted(...args);
}

export function emitTagAssigned(
    ...args: Parameters<EventDistributor['emitTagAssigned']>
): ReturnType<EventDistributor['emitTagAssigned']> {
    return readyEventDistributor().emitTagAssigned(...args);
}

export function emitTagUnassigned(
    ...args: Parameters<EventDistributor['emitTagUnassigned']>
): ReturnType<EventDistributor['emitTagUnassigned']> {
    return readyEventDistributor().emitTagUnassigned(...args);
}

export function emitVariablesChanged(
    ...args: Parameters<EventDistributor['emitVariablesChanged']>
): ReturnType<EventDistributor['emitVariablesChanged']> {
    return readyEventDistributor().emitVariablesChanged(...args);
}

export function passesOptionFilters(
    ...args: Parameters<EventDistributor['passesOptionFilters']>
): ReturnType<EventDistributor['passesOptionFilters']> {
    return readyEventDistributor().passesOptionFilters(...args);
}

export function notifyAll(
    ...args: Parameters<EventDistributor['notifyAll']>
): ReturnType<EventDistributor['notifyAll']> {
    return readyEventDistributor().notifyAll(...args);
}

export function resetTenantCountForTests(
    ...args: Parameters<EventDistributor['resetTenantCountForTests']>
): ReturnType<EventDistributor['resetTenantCountForTests']> {
    return readyEventDistributor().resetTenantCountForTests(...args);
}

export function notifyConsoleLogBatch(
    ...args: Parameters<EventDistributor['notifyConsoleLogBatch']>
): ReturnType<EventDistributor['notifyConsoleLogBatch']> {
    return readyEventDistributor().notifyConsoleLogBatch(...args);
}
