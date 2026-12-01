import {EventEmitter} from 'node:events';

import {Injectable} from '@nestjs/common';

import * as Observability from '../../../../platform/observability/Observability';
import {ObservabilityRecorder} from '../../../../platform/observability/services/observabilityRecorder.service';
import {publishDevice} from '../../../../platform/redis/services/redisDeviceSignals.service';
import {
    buildOutgoingEvent,
    buildOutgoingStatus
} from '../../../../platform/rpc/utils/builders';
import {fireAndForget} from '../../../../platform/shared/services/fireAndForget';
import {getLogger} from '../../../../platform/shared/services/logging/logger';
import {boundedLogDedupeSet} from '../../../../platform/shared/utils/boundedLogDedupeSet';
import {setComponentHooks} from '../../../../platform/shared/utils/componentHooks';
import * as AuditLogger from '../../../audit/public/audit.bridge';
import {resolveBluDeviceInfo, resolveModelString} from './BTHomeData';
import {DeviceEventLogger} from './DeviceEventLogger';
import * as EventDistributor from './EventDistributor';
import {
    __resetBluetoothStatusRouteCacheForTests,
    getBluetoothStatusRoutesForGateway,
    projectBluetoothComponentStatus
} from './ports/bluetoothStatusRoutes.slot';
import {setDeviceEventSink} from './ports/deviceEventSink.slot';

import type {
    BTHome,
    EntityEvent,
    entity_t,
    json_rpc_event,
    PathChange,
    ShellyEvent,
    ShellyMessageData,
    ShellyMessageIncoming,
    WaitingRoomEvent
} from '../../../../platform/rpc/types';
import type {ConsoleLogLine} from '../../../../platform/shared/types/consoleLogLine';
import type {BluetoothStatusRouteLoader} from '../../public/types/devices.bluetoothStatusRoutes.types';
import type {NotifyEventEnvelope} from '../../public/types/devices.shellyEvents.types';
import type {
    BluetoothStatusRoute,
    SourceSnapshot
} from '../../public/types/devices.virtualSource.types';
import type AbstractDevice from './AbstractDevice';

export function notifyComponentEvent(component: string, event: string) {
    const outgoingEvent = buildOutgoingEvent('FM_CLIENT', component, event);
    EventDistributor.notifyAll(outgoingEvent, {reason: component});
}

// Component status names a device; dispatch delivers it only to its readers.
export function notifyComponentStatus(patch: object, shellyID: string) {
    const key = Object.keys(patch)?.[0];
    if (!key) return;
    const outgoingEvent = buildOutgoingStatus('FM_CLIENT', patch);
    EventDistributor.notifyAll(outgoingEvent, {reason: key, shellyID});
}

// Frees the device's runtime ownership when it disconnects. The identity
// runtime connects it when it loads, so events never import that runtime.
type DisconnectRelease = (device: AbstractDevice) => Promise<void>;

export function emitShellyDeleted(device: AbstractDevice, username?: string) {
    const {shellyID} = device;
    const event: ShellyEvent.Delete = {
        method: 'Shelly.Delete',
        params: {shellyID}
    };
    EventDistributor.processAndNotifyAll(event, {device});
    AuditLogger.logDeviceDelete(shellyID, username);
    fireAndForget('publishDevice.deleted', () =>
        publishDevice({kind: 'deleted', shellyID})
    );
}

export function emitShellyDeviceInfo(device: AbstractDevice) {
    const {shellyID, info: deviceInfo} = device;
    const event: ShellyEvent.Info = {
        method: 'Shelly.Info',
        params: {shellyID, info: deviceInfo}
    };
    EventDistributor.processAndNotifyAll(event, {device});
}

function componentOfPath(path: string): string {
    const dot = path.indexOf('.');
    return dot === -1 ? path : path.slice(0, dot);
}

function isBluetoothComponentKey(key: string): boolean {
    return (
        key.startsWith('bthomedevice:') ||
        key.startsWith('bthomesensor:') ||
        key.startsWith('blutrv:')
    );
}

function bluetoothEventReasons(
    reason: string | string[],
    changes?: readonly PathChange[]
): string[] {
    const fromChanges = changes
        ?.map((change) => componentOfPath(change.path))
        .filter(isBluetoothComponentKey);
    if (fromChanges?.length) return Array.from(new Set(fromChanges));
    const reasons = Array.isArray(reason) ? reason : [reason];
    return reasons.filter(isBluetoothComponentKey);
}

function bluetoothEventChanges(
    status: Record<string, unknown>,
    changes?: readonly PathChange[]
): PathChange[] | undefined {
    if (!changes?.length) return undefined;
    const projectedKeys = new Set(Object.keys(status));
    const filtered = changes.filter((change) =>
        projectedKeys.has(componentOfPath(change.path))
    );
    return filtered.length > 0 ? filtered : undefined;
}

export async function promotedStatusRoutesForGateway(
    organizationId: string,
    gatewayExternalId: string,
    version: number = EventDistributor.getBluetoothGatewayInventoryVersion(
        organizationId,
        gatewayExternalId
    ),
    load?: BluetoothStatusRouteLoader
): Promise<ReadonlyMap<string, BluetoothStatusRoute>> {
    return getBluetoothStatusRoutesForGateway(
        organizationId,
        gatewayExternalId,
        version,
        load ? {load} : undefined
    );
}

export function __resetPromotedRoutesCacheForTests(): void {
    __resetBluetoothStatusRouteCacheForTests();
}

// The promoted routes the changed components belong to, one per added device.
function routesByDevice(
    reasons: readonly string[],
    promotedRoutes: ReadonlyMap<string, BluetoothStatusRoute>
): Map<string, BluetoothStatusRoute> {
    const devices = new Map<string, BluetoothStatusRoute>();
    for (const componentKey of reasons) {
        const route = promotedRoutes.get(componentKey);
        if (route) devices.set(route.externalId, route);
    }
    return devices;
}

export function promotedBluetoothStatusEvent(
    shellyID: string,
    status: Record<string, unknown>
): ShellyEvent.Status {
    return {
        method: 'Shelly.Status',
        params: {shellyID, status, partial: true}
    };
}

export function emitShellySettings(device: AbstractDevice) {
    const {shellyID, config: settings} = device;
    const event: ShellyEvent.Settings = {
        method: 'Shelly.Settings',
        params: {shellyID, settings}
    };
    EventDistributor.processAndNotifyAll(event, {device});
}

export function emitShellyPresenceTrack(
    device: AbstractDevice,
    objects: Array<{
        id: number;
        x: number;
        y: number;
        z: number;
        minz: number;
        maxz: number;
    }>,
    ts: number
) {
    const event: ShellyEvent.PresenceTrack = {
        method: 'Shelly.PresenceTrack',
        params: {shellyID: device.shellyID, objects, ts}
    };
    EventDistributor.processAndNotifyAll(event, {device});
}

export function emitShellyPresence(device: AbstractDevice) {
    const {shellyID, presence} = device;
    const event: ShellyEvent.Presence = {
        method: 'Shelly.Presence',
        params: {shellyID, presence}
    };
    EventDistributor.processAndNotifyAll(event, {device});
}

export function emitEntityAdded(entity: entity_t) {
    const event: EntityEvent.Added = {
        method: 'Entity.Added',
        params: {entityId: entity.id, entity}
    };
    EventDistributor.processAndNotifyAll(event, {
        shellyID: entity.source ?? undefined
    });
}

export function emitEntityUpdated(entity: entity_t) {
    // Payload mirrors Entity.Added so clients replace the stored entity in
    // place without a follow-up fetch.
    const event: json_rpc_event = {
        method: 'Entity.Updated',
        params: {entityId: entity.id, entity}
    };
    EventDistributor.processAndNotifyAll(event, {
        shellyID: entity.source ?? undefined
    });
}

export function emitEntityRemoved(entity: entity_t) {
    const event: EntityEvent.Removed = {
        method: 'Entity.Removed',
        params: {entityId: entity.id}
    };
    EventDistributor.processAndNotifyAll(event, {
        shellyID: entity.source ?? undefined
    });
}

export function emitEntityEvent(
    entity: entity_t,
    event:
        | 'single_push'
        | 'double_push'
        | 'triple_push'
        | 'long_push'
        | 'long_double_push'
        | 'long_triple_push'
        | 'rotate_left'
        | 'rotate_right'
        | 'hold_press'
) {
    const _event: EntityEvent.Event = {
        method: 'Entity.Event',
        params: {entityId: entity.id, event}
    };

    EventDistributor.processAndNotifyAll(_event, {
        shellyID: entity.source ?? undefined
    });
}

export function emitBTHomeDiscoveryResult(
    localName: string,
    mac: string,
    shellyID: string,
    modelId?: number,
    rssi?: number
) {
    const {
        modelId: modelString,
        productName,
        isRemote
    } = resolveBluDeviceInfo(undefined, modelId);
    const type = modelString ?? resolveModelString(modelId ?? -1) ?? localName;
    const displayName =
        productName !== 'BLE Device'
            ? productName
            : localName !== 'unknown'
              ? localName
              : 'BLE Device';
    const event: BTHome.DiscoveryResult = {
        method: 'BTHome.DiscoveryResult',
        params: {
            type,
            mac,
            shellyID,
            name: displayName,
            productName: productName !== 'BLE Device' ? productName : undefined,
            modelString,
            isRemote,
            modelId,
            localName: localName !== 'unknown' ? localName : undefined,
            rssi,
            heardAtMs: Date.now()
        }
    };
    EventDistributor.processAndNotifyAll(event, {shellyID});
}

export function emitShellyOtaProgress(
    device: AbstractDevice,
    event: 'ota_begin' | 'ota_progress' | 'ota_success' | 'ota_error',
    progressPercent?: number,
    msg?: string
) {
    const otaEvent: ShellyEvent.OtaProgress = {
        method: 'Shelly.OtaProgress',
        params: {
            shellyID: device.shellyID as string,
            event,
            progress_percent: progressPercent,
            msg
        }
    };
    EventDistributor.processAndNotifyAll(otaEvent, {device});
}

export function emitShellyDiscoveryDone(
    shellyID: string,
    discoveredDevicesCount: number
) {
    const event: BTHome.DiscoveryDone = {
        method: 'BTHome.DiscoveryDone',
        params: {shellyID, discoveredDevicesCount}
    };
    EventDistributor.processAndNotifyAll(event, {shellyID});
}

export function emitBTHomeControlLearning(
    shellyID: string,
    state: import('../../../../platform/rpc/types').BTHomeLearningState | null
) {
    const event: BTHome.ControlLearning = {
        method: 'BTHome.ControlLearning',
        params: {shellyID, state}
    };
    EventDistributor.processAndNotifyAll(event, {shellyID});
}

export function emitBTHomeControlsUpdated(shellyID: string) {
    const event: BTHome.ControlsUpdated = {
        method: 'BTHome.ControlsUpdated',
        params: {shellyID}
    };
    EventDistributor.processAndNotifyAll(event, {shellyID});
}

// One event per listener per flush: only a tenant-safe line reaches its tenant.
export function emitConsoleLogBatch(logs: ConsoleLogLine[]): Promise<void> {
    const event: json_rpc_event = {method: 'Console.Log', params: {batch: []}};
    return EventDistributor.notifyConsoleLogBatch(
        event,
        logs.map(({tenantId, tenantSafe, deviceId, ...wire}) => ({
            wire,
            tenantId,
            tenantSafe,
            deviceId
        }))
    );
}

export function emitWaitingRoomAccepted(id: number, organizationId: string) {
    const event: WaitingRoomEvent.Accepted = {
        method: 'WaitingRoomEvent.Accepted',
        params: {id}
    };
    EventDistributor.processAndNotifyAll(event, {organizationId});
}

/**
 * Batch variant — one event with all IDs instead of N individual events.
 * Used by accept-all to avoid saturating the event loop.
 */
export function emitWaitingRoomAcceptedBatch(
    ids: number[],
    organizationId: string
) {
    if (ids.length === 0) return;
    const event: json_rpc_event = {
        method: 'WaitingRoomEvent.Accepted',
        params: {ids}
    };
    EventDistributor.processAndNotifyAll(event, {organizationId});
}

export function emitWaitingRoomDenied(id: number, organizationId: string) {
    const event: WaitingRoomEvent.Denied = {
        method: 'WaitingRoomEvent.Denied',
        params: {id}
    };
    EventDistributor.processAndNotifyAll(event, {organizationId});
}

export interface DeviceEventDescriptor {
    attrs: ReadonlyArray<{name: string; type: string; desc: string}>;
}

export type DescriptorSource = 'component-class' | 'device-catalog' | null;

export interface EmitDeviceEventInput {
    device: AbstractDevice;
    raw: NotifyEventEnvelope;
    descriptor?: DeviceEventDescriptor;
    /** Where the descriptor came from. null = no source resolved. */
    descriptorSource?: DescriptorSource;
}

// Backend-internal bus. NOT through EventDistributor — that pipe carries
// plugin + metadata overhead irrelevant to internal consumers.
export interface DeviceEventEnvelope {
    shellyID: string;
    componentKey: string;
    componentType: string;
    event: string;
    ts: number | null;
    attrs: Record<string, unknown>;
    schema: ReadonlyArray<{name: string; type: string; desc: string}> | null;
    /**
     * 'component-class' = FM declared this event (doc-grounded SoT).
     * 'device-catalog'  = device's Webhook.ListAllSupported declared it.
     * null              = neither source knew about it.
     */
    descriptorSource: DescriptorSource;
}

export type DeviceEventListener = (envelope: DeviceEventEnvelope) => void;

const DEVICE_EVENT_TOPIC = 'event';

function buildDeviceEventEnvelope(
    input: EmitDeviceEventInput
): DeviceEventEnvelope | null {
    const component =
        typeof input.raw.component === 'string' ? input.raw.component : '';
    const event = typeof input.raw.event === 'string' ? input.raw.event : '';
    if (!component || !event) return null;
    const attrs = extractEventAttrs(input.raw);
    const schema = input.descriptor?.attrs ?? null;
    countUndeclaredAttrs(attrs, schema);
    return {
        shellyID: input.device.shellyID,
        componentKey: component,
        componentType: componentTypeOf(component),
        event,
        ts: typeof input.raw.ts === 'number' ? input.raw.ts : null,
        attrs,
        schema,
        descriptorSource: input.descriptorSource ?? null
    };
}

// Counts payload fields the device sent that aren't in the declared
// schema. Surfaces firmware drift (new fields) without changing data.
function countUndeclaredAttrs(
    attrs: Record<string, unknown>,
    schema: ReadonlyArray<{name: string}> | null
): void {
    if (!schema) return;
    const declared = new Set(schema.map((a) => a.name));
    for (const key of Object.keys(attrs)) {
        if (!declared.has(key)) {
            Observability.incrementCounter('device_event_attr_undeclared');
        }
    }
}

function componentTypeOf(componentKey: string): string {
    const colon = componentKey.indexOf(':');
    return colon === -1 ? componentKey : componentKey.slice(0, colon);
}

interface BuildMessageInput {
    component: string;
    event: string;
    input: EmitDeviceEventInput;
}

function buildDeviceEventMessage(b: BuildMessageInput) {
    return {
        method: `Shelly.Event.${b.component}.${b.event}`,
        params: {
            shellyID: b.input.device.shellyID,
            component: b.component,
            event: b.event,
            ts: b.input.raw.ts,
            attrs: extractEventAttrs(b.input.raw),
            schema: b.input.descriptor?.attrs ?? null
        }
    };
}

function malformedShapeKey(
    shellyID: string,
    raw: Record<string, unknown>
): string {
    return `${shellyID}|${Object.keys(raw).sort().join(',')}`;
}

const RESERVED_EVENT_KEYS = new Set(['component', 'id', 'event', 'ts']);

function extractEventAttrs(
    raw: Record<string, unknown>
): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const k in raw) {
        if (!RESERVED_EVENT_KEYS.has(k)) out[k] = raw[k];
    }
    return out;
}

/** What ShellyEvents offers its takers. */
export interface ShellyEventsContract
    extends Pick<
        ShellyEvents,
        | 'emitShellyConnected'
        | 'connectDisconnectRelease'
        | 'emitShellyDisconnected'
        | 'emitShellyStatus'
        | 'emitShellyMessage'
        | 'emitDeviceEvent'
        | 'onDeviceEvent'
        | 'broadcastDeviceEventForBackend'
    > {}

@Injectable()
export class ShellyEvents implements ShellyEventsContract {
    private readonly logger = getLogger('shelly-events');

    private eventCount = 0;

    private releaseOnDisconnect: DisconnectRelease | undefined;

    private readonly deviceEventBus = new EventEmitter();

    // Shape-keyed (values excluded) so a single anomaly type warns once per device.
    private readonly loggedMalformedShapes = boundedLogDedupeSet();

    public constructor(
        private readonly deviceEventLogger: DeviceEventLogger,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {
        // Surface listener leaks instead of letting the default-10 warning fire.
        this.deviceEventBus.setMaxListeners(32);
        this.observabilityRecorder.registerModule('shellyEvents', {
            stats: () => ({
                connects: this.observabilityRecorder.getCounter(
                    'shelly_connect_emitted'
                ),
                disconnects: this.observabilityRecorder.getCounter(
                    'shelly_disconnect_emitted'
                ),
                totalEvents: this.eventCount
            }),
            topology: {
                role: 'transform',
                cluster: 'pipeline',
                upstreams: ['registry'],
                downstreams: ['events'],
                label: 'Shelly Events',
                description: 'Device lifecycle event emitter',
                route: '/monitoring/events'
            }
        });
        // Every device announces its changes through these.
        setDeviceEventSink({
            emitEntityAdded,
            emitEntityRemoved,
            emitEntityUpdated,
            emitShellySettings,
            emitShellyStatus: (device, reason, changes, journal) =>
                this.emitShellyStatus(device, reason, changes, journal),
            emitShellyDisconnected: (device) =>
                this.emitShellyDisconnected(device),
            emitShellyConnected: (device) => this.emitShellyConnected(device),
            emitShellyDeviceInfo,
            emitShellyPresence
        });
        // Component pushes from the platform base class go out through these.
        setComponentHooks({
            notifyEvent: notifyComponentEvent,
            notifyStatus: notifyComponentStatus
        });
    }

    public emitShellyConnected(device: AbstractDevice) {
        this.observabilityRecorder.incrementCounter('shelly_connect_emitted');
        // Owner-scoped consumers drop this event; the owner must be bound first.
        if (!EventDistributor.getDeviceOrg(device.shellyID)) {
            this.observabilityRecorder.incrementCounter(
                'shelly_connect_without_owner'
            );
        }
        this.logger.info(
            'emitShellyConnected shellyID:[%s] model:[%s]',
            device.shellyID,
            device.info?.model
        );
        const deviceJSON = device.toJSON();
        const event: ShellyEvent.Connect = {
            method: 'Shelly.Connect',
            params: {
                shellyID: device.shellyID,
                device: deviceJSON,
                emittedAt: Date.now()
            }
        };
        EventDistributor.processAndNotifyAll(event, {device});
        AuditLogger.logDeviceOnline(device.shellyID);
        fireAndForget('publishDevice.connected', () =>
            publishDevice({kind: 'connected', shellyID: device.shellyID})
        );
    }

    public connectDisconnectRelease(
        release: DisconnectRelease | undefined
    ): void {
        this.releaseOnDisconnect = release;
    }

    public emitShellyDisconnected(device: AbstractDevice) {
        this.observabilityRecorder.incrementCounter(
            'shelly_disconnect_emitted'
        );
        const {shellyID} = device;
        const event: ShellyEvent.Disconnect = {
            method: 'Shelly.Disconnect',
            params: {shellyID, emittedAt: Date.now()}
        };
        EventDistributor.processAndNotifyAll(event, {device});
        AuditLogger.logDeviceOffline(shellyID);
        fireAndForget('publishDevice.disconnected', () =>
            publishDevice({kind: 'disconnected', shellyID})
        );
        fireAndForget('releaseDeviceRuntimeOwnership', async () => {
            await this.releaseOnDisconnect?.(device);
        });
    }

    public emitShellyStatus(
        device: AbstractDevice,
        reason: string | string[],
        changes?: PathChange[],
        journal?: {tsEpochSec?: number}
    ) {
        const {shellyID, status} = device;
        const event: ShellyEvent.Status = {
            method: 'Shelly.Status',
            params: {shellyID, status}
        };
        EventDistributor.processAndNotifyAll(event, {
            device,
            reason,
            changes
        });
        fireAndForget('emitPromotedBluetoothStatus', () =>
            this.emitPromotedBluetoothStatus(device, reason, changes, journal)
        );
    }

    private async emitPromotedBluetoothStatus(
        gatewayDevice: AbstractDevice,
        reason: string | string[],
        changes?: readonly PathChange[],
        journal?: {tsEpochSec?: number}
    ): Promise<void> {
        const reasons = bluetoothEventReasons(reason, changes);
        if (reasons.length === 0) return;
        const organizationId = EventDistributor.getDeviceOrg(
            gatewayDevice.shellyID
        );
        if (!organizationId) return;
        const promotedRoutes = await promotedStatusRoutesForGateway(
            organizationId,
            gatewayDevice.shellyID
        );
        if (promotedRoutes.size === 0) return;
        const gateway: SourceSnapshot = {
            presence: gatewayDevice.presence,
            status: gatewayDevice.status as Record<string, unknown>
        };
        const devices = routesByDevice(reasons, promotedRoutes);
        for (const device of devices.values()) {
            const status = projectBluetoothComponentStatus({device, gateway});
            if (Object.keys(status).length === 0) continue;
            const projectedChanges = bluetoothEventChanges(status, changes);
            const event = promotedBluetoothStatusEvent(
                device.externalId,
                status
            );
            await EventDistributor.processAndNotifyAll(event, {
                shellyID: device.externalId,
                reason: reasons,
                changes: projectedChanges,
                bluetoothRoute: device
            });
            if (journal && projectedChanges) {
                this.deviceEventLogger.captureProjectedChanges({
                    sourceDevice: gatewayDevice,
                    deviceId: device.deviceListId,
                    shellyId: device.externalId,
                    organizationId: device.organizationId,
                    tsEpochSec: journal.tsEpochSec,
                    changes: projectedChanges
                });
            }
        }
    }

    public emitShellyMessage(
        device: AbstractDevice,
        res: ShellyMessageIncoming,
        req?: ShellyMessageData
    ) {
        this.eventCount++;
        const event: ShellyEvent.Message = {
            method: 'Shelly.Message',
            params: {shellyID: device.shellyID, message: res, req}
        };
        EventDistributor.processAndNotifyAll(event, {device});
    }

    // UI fan-out: Shelly.Event.<component>.<event>. Backend consumers use
    // broadcastDeviceEventForBackend instead.
    public emitDeviceEvent(input: EmitDeviceEventInput): void {
        const component =
            typeof input.raw.component === 'string' ? input.raw.component : '';
        const event =
            typeof input.raw.event === 'string' ? input.raw.event : '';
        if (!component || !event) {
            this.reportMalformedEvent(input.device, input.raw);
            return;
        }
        EventDistributor.processAndNotifyAll(
            buildDeviceEventMessage({component, event, input}),
            {device: input.device}
        );
    }

    public onDeviceEvent(listener: DeviceEventListener): () => void {
        this.deviceEventBus.on(DEVICE_EVENT_TOPIC, listener);
        return () => this.deviceEventBus.off(DEVICE_EVENT_TOPIC, listener);
    }

    // Called for every NotifyEvent. Drops malformed envelopes so subscribers
    // always receive a complete shape; counter bump makes drops observable.
    public broadcastDeviceEventForBackend(input: EmitDeviceEventInput): void {
        // Untrusted (no org) devices never reach the alert bus.
        if (!EventDistributor.getDeviceOrg(input.device.shellyID)) {
            this.observabilityRecorder.incrementCounter(
                'device_event_untrusted_skipped'
            );
            return;
        }
        const envelope = buildDeviceEventEnvelope(input);
        if (!envelope) {
            this.observabilityRecorder.incrementCounter(
                'device_event_backend_bus_malformed'
            );
            return;
        }
        this.deviceEventBus.emit(DEVICE_EVENT_TOPIC, envelope);
    }

    private reportMalformedEvent(
        device: AbstractDevice,
        raw: NotifyEventEnvelope
    ): void {
        this.logMalformedOnce(device.shellyID, raw);
        this.observabilityRecorder.incrementCounter(
            'unknown_device_event_malformed'
        );
    }

    private warnMalformedShape(
        shellyID: string,
        raw: Record<string, unknown>
    ): void {
        this.logger.warn(
            'Malformed NotifyEvent from %s — missing component/event field, fields: %s',
            shellyID,
            Object.keys(raw).join(',')
        );
    }

    private logMalformedOnce(
        shellyID: string,
        raw: Record<string, unknown>
    ): void {
        const key = malformedShapeKey(shellyID, raw);
        if (this.loggedMalformedShapes.has(key)) return;
        this.loggedMalformedShapes.record(key);
        this.warnMalformedShape(shellyID, raw);
    }
}
