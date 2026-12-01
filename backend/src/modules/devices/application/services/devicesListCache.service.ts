import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../platform/config';
import {BoundedMap} from '../../../../platform/shared/services/boundedMap';
import {bluCacheEntryFresh} from '../utils/component/bluCacheFreshness';
import * as EventDistributor from './EventDistributor';
import {
    listBluetoothDevices,
    listBluetoothDevicesByExternalIds
} from './ports/deviceListSource.slot';

import type {BluetoothDeviceDto} from '../../../../types/api/virtualdevice';
import type AbstractDevice from './AbstractDevice';

// Inventory events refresh exact changed rows. This TTL is only a recovery
// fence for a missed cross-instance signal, not the normal refresh mechanism.
const BLU_CACHE_TTL_MS = 5 * 60_000;

interface BluCacheEntry {
    expiresAt: number;
    // Bluetooth-inventory version at fetch time: a promote/demote/delete busts
    // the entry immediately, not after the TTL.
    version: number;
    data: Map<string, BluetoothDeviceDto>;
}

/** What DeviceListCache offers its takers. */
export interface DeviceListCacheContract
    extends Pick<
        DeviceListCache,
        'filteredDevices' | 'loadBluetoothCacheForOrg'
    > {}

/** The short-lived device list caches: filtered lists per user and the Bluetooth inventory per organization. */
@Injectable()
export class DeviceListCache implements DeviceListCacheContract {
    // Sized on first use: tuning is not ready at construction.
    private filtered: BoundedMap<string, AbstractDevice[]> | undefined;
    // Insertion-ordered LRU: the oldest entry is keys().next(); re-insertion refreshes recency.
    private readonly bluByOrg = new Map<string, BluCacheEntry>();
    private readonly bluLoadsByOrg = new Map<string, Promise<BluCacheEntry>>();

    /** Short-TTL cache so each page of a chunked device.list skips getAll() and the access filter. */
    public filteredDevices(): BoundedMap<string, AbstractDevice[]> {
        this.filtered ??= new BoundedMap<string, AbstractDevice[]>({
            maxSize: tuning.device.filteredCacheMaxEntries,
            ttlMs: tuning.device.cacheTtlMs
        });
        return this.filtered;
    }

    public async loadBluetoothCacheForOrg(
        organizationId: string
    ): Promise<Map<string, BluetoothDeviceDto>> {
        const fresh = this.readFresh(organizationId);
        if (fresh) return fresh;
        // Five API users can miss the same org at once. Share that one database
        // read instead of launching five full-inventory queries in parallel.
        const existingLoad = this.bluLoadsByOrg.get(organizationId);
        if (existingLoad) return (await existingLoad).data;
        const loading = this.refresh(organizationId);
        this.bluLoadsByOrg.set(organizationId, loading);
        try {
            const entry = await loading;
            this.store(organizationId, entry);
            this.evictOldest();
            return entry.data;
        } finally {
            if (this.bluLoadsByOrg.get(organizationId) === loading) {
                this.bluLoadsByOrg.delete(organizationId);
            }
        }
    }

    private readFresh(
        organizationId: string
    ): Map<string, BluetoothDeviceDto> | null {
        const hit = this.bluByOrg.get(organizationId);
        if (
            !hit ||
            !bluCacheEntryFresh(
                hit,
                Date.now(),
                EventDistributor.getBluetoothInventoryVersion(organizationId)
            )
        ) {
            return null;
        }
        this.bluByOrg.delete(organizationId);
        this.bluByOrg.set(organizationId, hit);
        return hit.data;
    }

    private async refresh(organizationId: string): Promise<BluCacheEntry> {
        const current = this.bluByOrg.get(organizationId);
        if (!current || current.expiresAt <= Date.now()) {
            return this.fetch(organizationId);
        }
        const changes = EventDistributor.getBluetoothInventoryChanges(
            organizationId,
            current.version
        );
        if (changes.externalIds === null) return this.fetch(organizationId);
        if (changes.externalIds.length === 0) return current;
        const changed = await listBluetoothDevicesByExternalIds(
            organizationId,
            changes.externalIds
        );
        const data = new Map(current.data);
        for (const externalId of changes.externalIds) data.delete(externalId);
        for (const device of changed) data.set(device.externalId, device);
        return {
            expiresAt: Date.now() + BLU_CACHE_TTL_MS,
            version: changes.version,
            data
        };
    }

    private async fetch(organizationId: string): Promise<BluCacheEntry> {
        const data = new Map<string, BluetoothDeviceDto>();
        const version =
            EventDistributor.getBluetoothInventoryVersion(organizationId);
        const page = await listBluetoothDevices(organizationId, {limit: 0});
        for (const blu of page.items) data.set(blu.externalId, blu);
        return {expiresAt: Date.now() + BLU_CACHE_TTL_MS, version, data};
    }

    private store(organizationId: string, entry: BluCacheEntry): void {
        this.bluByOrg.delete(organizationId);
        this.bluByOrg.set(organizationId, entry);
    }

    private evictOldest(): void {
        while (this.bluByOrg.size > tuning.virtualDevice.bluCacheMaxOrgs) {
            const oldest = this.bluByOrg.keys().next().value;
            if (oldest === undefined) return;
            this.bluByOrg.delete(oldest);
        }
    }
}
