import {Injectable, type OnModuleInit} from '@nestjs/common';

import {ObservabilityRecorder} from '../../../../platform/observability/services/observabilityRecorder.service';
import {internalCaller} from '../../../../platform/rpc/callerFactory';
import {getLogger} from '../../../../platform/shared/services/logging/logger';
import * as AuditLogger from '../../../audit/public/audit.bridge';
import * as bluAssistConnectionTracker from './bluAssistConnectionTracker';
import * as EventDistributor from './EventDistributor';
import {readyDeviceCollector} from './ports/deviceCollector.slot';
import {
    clearAnomalyBandCacheForDevice,
    clearChangeEventCacheForDevice,
    clearEnergyClassifierCacheForDevice,
    clearEnergyOverrideCacheForDevice
} from './ports/deviceRemovalCaches.slot';

import type AbstractDevice from './AbstractDevice';

// entityId → {device, entity} index: O(1) lookups instead of a scan per Entity.* RPC.
// Invalidated by register/deleteDevice and Entity.Added/Removed events; rebuilt lazily.
type EntityRef = {
    device: AbstractDevice;
    entity: AbstractDevice['entities'][number];
};

interface EntityListener {
    id: number;
    eventName: string;
}

/** What DeviceCollector offers its takers. */
export interface DeviceCollectorContract
    extends Pick<
        DeviceCollector,
        | 'startEntityIndexListeners'
        | 'stopEntityIndexListeners'
        | 'getCollectorVersion'
        | 'register'
        | 'getAllShellyIDs'
        | 'getAll'
        | 'getDevice'
        | 'deleteDevice'
        | 'dropDeviceConnections'
        | 'findEntityAndDevice'
    > {}

@Injectable()
export class DeviceCollector implements DeviceCollectorContract, OnModuleInit {
    private readonly logger = getLogger('DeviceCollector');
    private readonly devices: Map<string, AbstractDevice> = new Map();
    private readonly entityIndex: Map<string, EntityRef> = new Map();
    private entityIndexBuilt = false;
    private readonly entityListeners: EntityListener[] = [];

    // Monotonic version — bumped on register/delete for cache invalidation.
    private collectorVersion = 0;

    constructor(private readonly recorder: ObservabilityRecorder) {
        this.recorder.registerModule('devices', {
            stats: () => {
                let online = 0;
                let offline = 0;
                const sources: Record<string, number> = {};
                const models: Record<string, number> = {};
                for (const device of this.devices.values()) {
                    if (device.online) online++;
                    else offline++;
                    const src = device.source || 'unknown';
                    sources[src] = (sources[src] ?? 0) + 1;
                    const model = device.info?.model || 'unknown';
                    models[model] = (models[model] ?? 0) + 1;
                }
                return {
                    total: this.devices.size,
                    online,
                    offline,
                    sourceCount: Object.keys(sources).length,
                    modelCount: Object.keys(models).length,
                    ...Object.fromEntries(
                        Object.entries(sources).map(([k, v]) => [
                            `source_${k}`,
                            v
                        ])
                    )
                };
            },
            topology: {
                role: 'source',
                cluster: 'ingest',
                upstreams: ['mdns'],
                downstreams: ['waitingRoom', 'deviceInit'],
                label: 'Devices',
                description: 'Connected device fleet',
                route: '/monitoring/device-ingest'
            }
        });
    }

    public onModuleInit(): void {
        // Audit rows name devices by logical id; wired once the audit queue exists.
        AuditLogger.connectAuditDeviceLookup(this.getDevice.bind(this));
    }

    private buildEntityIndex(): void {
        this.entityIndex.clear();
        for (const device of this.devices.values()) {
            for (const entity of device.entities) {
                this.entityIndex.set(entity.id, {device, entity});
            }
        }
        this.entityIndexBuilt = true;
    }

    private invalidateEntityIndex(): void {
        this.entityIndex.clear();
        this.entityIndexBuilt = false;
    }

    startEntityIndexListeners(): void {
        if (this.entityListeners.length > 0) return;
        for (const eventName of ['Entity.Added', 'Entity.Removed']) {
            const id = EventDistributor.addEventListener(
                internalCaller(),
                eventName,
                {},
                // Full invalidation: O(1) clear, no mid-iteration races on
                // rapid add/remove bursts. Next lookup rebuilds lazily.
                () => this.invalidateEntityIndex()
            );
            this.entityListeners.push({id, eventName});
        }
    }

    stopEntityIndexListeners(): void {
        for (const {id, eventName} of this.entityListeners.splice(0)) {
            EventDistributor.removeEventListener(id, eventName);
        }
        this.invalidateEntityIndex();
    }

    getCollectorVersion(): number {
        return this.collectorVersion;
    }

    register(shelly: AbstractDevice): boolean {
        const old = this.devices.get(shelly.shellyID);
        let reconnected = false;
        if (old !== undefined) {
            this.logger.mark(
                'destroying old connection shellyID:[%s]',
                shelly.shellyID
            );
            AuditLogger.logDeviceReconnectReplace(shelly.shellyID, {
                oldSource: old.source,
                newSource: shelly.source
            });
            this.devices.delete(shelly.shellyID);
            // Skip delete event during reconnection - the device is being replaced, not deleted
            old.destroy({skipDeleteEvent: true});
            reconnected = true;
        }

        if (shelly.source === 'local') {
            const originalID = shelly.shellyID
                .replace('.local', '')
                .toLowerCase();
            if (this.devices.get(originalID) !== undefined) {
                this.logger.mark(
                    'destroying duplicate mdns connection shellyID:[%s]',
                    shelly.shellyID
                );
                // Skip delete event - this is a duplicate connection being cleaned up, not a device deletion
                shelly.destroy({skipDeleteEvent: true});
                return false;
            }
        }

        this.logger.mark(
            'registering new device id:[%s] prot:[%s]',
            shelly.shellyID,
            shelly.source
        );

        shelly.reconnected = reconnected;
        this.devices.set(shelly.shellyID, shelly);
        this.invalidateEntityIndex();
        this.collectorVersion++;
        this.recorder.incrementCounter('devices_connected');
        if (reconnected) this.recorder.incrementCounter('devices_reconnected');
        return true;
    }

    getAllShellyIDs() {
        return this.devices.keys();
    }

    getAll() {
        return Array.from(this.devices.values());
    }

    getDevice(shellyID: string) {
        return this.devices.get(shellyID);
    }

    deleteDevice(shellyID: string) {
        this.logger.mark('starting device delete for', shellyID);
        const device = this.devices.get(shellyID);
        if (!device) {
            this.logger.warn('device not found', shellyID);
            return;
        }
        this.devices.delete(shellyID);
        this.invalidateEntityIndex();
        this.collectorVersion++;
        clearEnergyClassifierCacheForDevice(shellyID);
        clearEnergyOverrideCacheForDevice(device.id);
        clearAnomalyBandCacheForDevice(shellyID);
        clearChangeEventCacheForDevice(shellyID);
        device.destroy();
        EventDistributor.clearDeviceOrg(shellyID);
        bluAssistConnectionTracker.clearDevice(shellyID);
        this.recorder.incrementCounter('devices_disconnected');
        this.logger.debug(
            'disconnected & removed cached data for device',
            shellyID
        );
    }

    // Connection-only teardown: the org binding stays, it approves the reconnect.
    dropDeviceConnections(shellyIDs: readonly string[]): void {
        let changed = false;
        for (const shellyID of new Set(shellyIDs)) {
            if (!shellyID) continue;
            const device = this.devices.get(shellyID);
            if (!device) continue;
            changed = true;
            this.devices.delete(shellyID);
            clearEnergyClassifierCacheForDevice(shellyID);
            clearEnergyOverrideCacheForDevice(device.id);
            clearAnomalyBandCacheForDevice(shellyID);
            clearChangeEventCacheForDevice(shellyID);
            device.destroy({skipDeleteEvent: true});
            bluAssistConnectionTracker.clearDevice(shellyID);
            this.recorder.incrementCounter('devices_disconnected');
            this.logger.info('closed device connection: %s', shellyID);
        }
        if (!changed) return;
        this.invalidateEntityIndex();
        this.collectorVersion++;
    }

    // O(1) entity lookup. The index is invalidated by register/deleteDevice
    // and by Entity.Added/Entity.Removed bus events (see start...Listeners),
    // so a cache hit is always consistent without a per-call staleness check.
    findEntityAndDevice(id: string): EntityRef | undefined {
        if (!this.entityIndexBuilt) this.buildEntityIndex();
        return this.entityIndex.get(id);
    }
}

export function startEntityIndexListeners() {
    return readyDeviceCollector().startEntityIndexListeners();
}

export function stopEntityIndexListeners() {
    return readyDeviceCollector().stopEntityIndexListeners();
}

export function getCollectorVersion() {
    return readyDeviceCollector().getCollectorVersion();
}

export function register(shelly: AbstractDevice) {
    return readyDeviceCollector().register(shelly);
}

export function getAllShellyIDs() {
    return readyDeviceCollector().getAllShellyIDs();
}

export function getAll() {
    return readyDeviceCollector().getAll();
}

export function getDevice(shellyID: string) {
    return readyDeviceCollector().getDevice(shellyID);
}

export function deleteDevice(shellyID: string) {
    return readyDeviceCollector().deleteDevice(shellyID);
}

export function dropDeviceConnections(shellyIDs: readonly string[]) {
    return readyDeviceCollector().dropDeviceConnections(shellyIDs);
}

export function findEntityAndDevice(id: string) {
    return readyDeviceCollector().findEntityAndDevice(id);
}
