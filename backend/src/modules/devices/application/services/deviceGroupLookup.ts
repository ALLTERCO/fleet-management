import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../platform/config/tuning';
import * as postgres from '../../../../platform/database/PostgresProvider';
import {incrementCounter} from '../../../../platform/observability/services/counters';
import {BoundedMap} from '../../../../platform/shared/services/boundedMap';
import {SingleFlight} from '../../../../platform/shared/services/singleFlight';
import {TickBatchLoader} from '../../../../platform/shared/services/tickBatchLoader';
import {identityAccess} from '../../../identity-access/public/facade/identityAccess.facade';
import {
    nextPageStart,
    parseBatchRows,
    parseGroups,
    parseMapRows
} from '../utils/devicesGroupRows.util';
import {readyDeviceGroupLookup} from './ports/deviceGroupLookup.slot';

import type {
    DeviceGroup,
    DeviceGroupMapRow,
    DeviceGroupsLookup
} from '../types/devicesGroup.types';

export type {DeviceGroup, DeviceGroupMapRow, DeviceGroupsLookup};

// Must not exceed the cap in organization.fn_group_find_by_devices; it bounds
// how long one batch holds a pool connection.
export const DEVICE_GROUP_LOOKUP_BATCH_LIMIT = 100;
// Must not exceed the cap in organization.fn_group_device_map_page.
export const DEVICE_GROUP_MAP_PAGE_LIMIT = 1000;

export interface DeviceGroupSubject {
    organizationId: string;
    externalId: string;
    // device.list row id; not positive while the device has no row.
    deviceId: number;
}

export interface OrgDeviceGroupMapsDeps {
    // Grouped devices kept over all organizations together.
    maxEntries: number;
    pageLimit: number;
    currentVersion(organizationId: string): number;
    loadPage(
        organizationId: string,
        afterDeviceId: number | null
    ): Promise<DeviceGroupMapRow[]>;
    readOne(
        organizationId: string,
        externalId: string
    ): Promise<DeviceGroupsLookup>;
    // One device's groups at a version; concurrent reads share one call.
    readOneGroups(
        subject: DeviceGroupSubject,
        version: number
    ): Promise<DeviceGroup[]>;
}

interface MapEntry {
    // 0 when the row is not known (the id came from a change signal).
    deviceId: number;
    groups: DeviceGroup[];
}

type MapState = 'loading' | 'ready' | 'over-budget';

interface OrgGroupMap {
    version: number;
    state: MapState;
    ready: Promise<boolean>;
    entries: Map<string, MapEntry>;
    groupedRows: Set<number>;
    // Devices changed since the load; read again once, together.
    changed: Set<string>;
    changedRead?: Promise<void>;
}

// Device -> groups per org and version; a device not in it has no groups.
export class OrgDeviceGroupMaps {
    readonly #deps: OrgDeviceGroupMapsDeps;
    // Insertion order is recency: the first map is evicted first.
    readonly #maps = new Map<string, OrgGroupMap>();
    #entryCount = 0;

    constructor(deps: OrgDeviceGroupMapsDeps) {
        this.#deps = deps;
    }

    // Undefined when the organization is too large for the map.
    async read(
        subject: DeviceGroupSubject
    ): Promise<DeviceGroup[] | undefined> {
        const map = this.#current(subject.organizationId);
        if (!(await map.ready)) return undefined;
        await this.#readChanged(subject.organizationId, map);
        const known = answerFromMap(map, subject);
        if (known) {
            incrementCounter('device_group_metadata_cache_hits_total');
            return known;
        }
        return this.#verify(subject, map);
    }

    // Call right after the version moved; no ids means reload on next need.
    noteVersionChange(
        organizationId: string,
        externalIds?: readonly string[]
    ): void {
        const map = this.#maps.get(organizationId);
        if (!map) return;
        const version = this.#deps.currentVersion(organizationId);
        if (!externalIds || map.version !== version - 1) {
            this.forget(organizationId);
            return;
        }
        map.version = version;
        this.#markChanged(organizationId, map, externalIds);
    }

    // Membership of these devices may have changed with no version change.
    noteDevicesChanged(
        organizationId: string,
        externalIds: readonly string[]
    ): void {
        const map = this.#maps.get(organizationId);
        if (map) this.#markChanged(organizationId, map, externalIds);
    }

    forget(organizationId: string): void {
        const map = this.#maps.get(organizationId);
        if (!map) return;
        this.#maps.delete(organizationId);
        this.#entryCount -= map.entries.size;
    }

    has(organizationId: string): boolean {
        return this.#maps.has(organizationId);
    }

    get size(): number {
        return this.#entryCount;
    }

    #current(organizationId: string): OrgGroupMap {
        const version = this.#deps.currentVersion(organizationId);
        const existing = this.#maps.get(organizationId);
        if (existing?.version === version) {
            this.#maps.delete(organizationId);
            this.#maps.set(organizationId, existing);
            return existing;
        }
        this.forget(organizationId);
        const map: OrgGroupMap = {
            version,
            state: 'loading',
            ready: Promise.resolve(false),
            entries: new Map(),
            groupedRows: new Set(),
            changed: new Set()
        };
        map.ready = this.#load(organizationId, map);
        this.#maps.set(organizationId, map);
        return map;
    }

    async #load(organizationId: string, map: OrgGroupMap): Promise<boolean> {
        incrementCounter('device_group_metadata_cache_misses_total');
        let rows: DeviceGroupMapRow[] | null;
        try {
            rows = await this.#readAllPages(organizationId);
        } catch (error) {
            if (this.#maps.get(organizationId) === map) {
                this.forget(organizationId);
            }
            throw error;
        }
        if (!rows) {
            map.state = 'over-budget';
            return false;
        }
        for (const row of rows) {
            map.entries.set(row.externalId, {
                deviceId: row.deviceId,
                groups: row.groups
            });
            map.groupedRows.add(row.deviceId);
        }
        map.state = 'ready';
        if (this.#maps.get(organizationId) === map) {
            this.#entryCount += map.entries.size;
            this.#evictOthers(map);
        }
        return true;
    }

    // Null when the organization has more grouped devices than the budget.
    async #readAllPages(
        organizationId: string
    ): Promise<DeviceGroupMapRow[] | null> {
        const rows: DeviceGroupMapRow[] = [];
        let after: number | null = null;
        for (;;) {
            const page = await this.#deps.loadPage(organizationId, after);
            rows.push(...page);
            if (rows.length > this.#deps.maxEntries) return null;
            if (page.length < this.#deps.pageLimit) return rows;
            after = nextPageStart(page, after);
        }
    }

    #evictOthers(keep: OrgGroupMap): void {
        for (const [organizationId, map] of this.#maps) {
            if (this.#entryCount <= this.#deps.maxEntries) return;
            if (map !== keep) this.forget(organizationId);
        }
    }

    #markChanged(
        organizationId: string,
        map: OrgGroupMap,
        externalIds: readonly string[]
    ): void {
        if (map.state === 'over-budget') return;
        if (
            map.state !== 'ready' ||
            map.changed.size + externalIds.length > this.#deps.pageLimit
        ) {
            this.forget(organizationId);
            return;
        }
        for (const id of externalIds) map.changed.add(id);
    }

    // All changed devices are read once, batched, by the first device that needs the map.
    async #readChanged(
        organizationId: string,
        map: OrgGroupMap
    ): Promise<void> {
        if (map.changed.size === 0) return;
        map.changedRead ??= this.#readChangedOnce(organizationId, map).finally(
            () => {
                map.changedRead = undefined;
            }
        );
        await map.changedRead;
    }

    async #readChangedOnce(
        organizationId: string,
        map: OrgGroupMap
    ): Promise<void> {
        const ids = [...map.changed];
        map.changed.clear();
        let results: DeviceGroupsLookup[];
        try {
            incrementCounter('device_group_metadata_cache_misses_total');
            results = await Promise.all(
                ids.map((id) => this.#deps.readOne(organizationId, id))
            );
        } catch (error) {
            for (const id of ids) map.changed.add(id);
            throw error;
        }
        ids.forEach((id, index) => {
            // Changed again while this read ran: the next pass reads it.
            if (map.changed.has(id)) return;
            const result = results[index];
            this.#store(organizationId, map, {
                externalId: id,
                deviceId: map.entries.get(id)?.deviceId ?? 0,
                groups: result.found ? result.groups : []
            });
        });
    }

    // Re-admitted device or a new id on a grouped row: read once, then keep.
    async #verify(
        subject: DeviceGroupSubject,
        map: OrgGroupMap
    ): Promise<DeviceGroup[]> {
        incrementCounter('device_group_metadata_cache_misses_total');
        const version = map.version;
        const groups = await this.#deps.readOneGroups(subject, version);
        if (map.version === version && !map.changed.has(subject.externalId)) {
            this.#store(subject.organizationId, map, {
                externalId: subject.externalId,
                deviceId: subject.deviceId,
                groups
            });
        }
        return groups;
    }

    #store(
        organizationId: string,
        map: OrgGroupMap,
        row: DeviceGroupMapRow
    ): void {
        const counted = this.#maps.get(organizationId) === map;
        const before = map.entries.size;
        const previous = map.entries.get(row.externalId);
        if (previous && row.groups.length === 0) {
            map.groupedRows.delete(previous.deviceId);
        }
        if (row.groups.length === 0 && row.deviceId <= 0) {
            map.entries.delete(row.externalId);
        } else {
            map.entries.set(row.externalId, {
                deviceId: row.deviceId,
                groups: row.groups
            });
        }
        if (row.groups.length > 0 && row.deviceId > 0) {
            map.groupedRows.add(row.deviceId);
        }
        if (!counted) return;
        this.#entryCount += map.entries.size - before;
        this.#evictOthers(map);
    }
}

function answerFromMap(
    map: OrgGroupMap,
    subject: DeviceGroupSubject
): DeviceGroup[] | undefined {
    const entry = map.entries.get(subject.externalId);
    if (entry) {
        const sameRow =
            entry.deviceId <= 0 || entry.deviceId === subject.deviceId;
        return sameRow ? entry.groups : undefined;
    }
    return map.groupedRows.has(subject.deviceId) ? undefined : [];
}

// For devices the map cannot answer (no row id, org over budget); org and version gate it.
interface DeviceGroupsCacheEntry {
    orgId: string;
    orgVersion: number;
    groups: DeviceGroup[];
}

/** What DeviceGroupLookup offers its takers. */
export interface DeviceGroupLookupContract
    extends Pick<
        DeviceGroupLookup,
        | 'readDeviceGroups'
        | 'noteDeviceGroupVersionChange'
        | 'noteDeviceGroupsChanged'
        | 'forgetOrganizationDeviceGroups'
        | 'hasOrganizationDeviceGroups'
        | 'forgetDeviceGroups'
        | 'deviceGroupCacheSize'
        | 'lookupDeviceGroups'
        | 'loadDeviceGroupMapPage'
    > {}

@Injectable()
export class DeviceGroupLookup implements DeviceGroupLookupContract {
    private readonly loader = new TickBatchLoader<DeviceGroupsLookup>({
        maxBatchSize: DEVICE_GROUP_LOOKUP_BATCH_LIMIT,
        loadBatch: this.loadDeviceGroups.bind(this)
    });

    private readonly orgMaps = new OrgDeviceGroupMaps({
        maxEntries: tuning.device.groupsCacheMax,
        pageLimit: DEVICE_GROUP_MAP_PAGE_LIMIT,
        currentVersion: identityAccess.getDeviceGroupMetadataVersion,
        loadPage: this.loadDeviceGroupMapPage.bind(this),
        readOne: (organizationId, externalId) =>
            this.loader.load(organizationId, externalId),
        readOneGroups: (subject, version) =>
            this.readOneGroups(subject, version)
    });

    private readonly deviceGroupsCache = new BoundedMap<
        string,
        DeviceGroupsCacheEntry
    >({
        maxSize: tuning.device.groupsCacheMax
    });

    private readonly deviceGroupReads = new SingleFlight<string, DeviceGroup[]>(
        'device_groups'
    );

    // Groups attached to a device's events.
    async readDeviceGroups(
        subject: DeviceGroupSubject
    ): Promise<DeviceGroup[]> {
        if (Number.isSafeInteger(subject.deviceId) && subject.deviceId > 0) {
            const groups = await this.orgMaps.read(subject);
            if (groups) return groups;
        }
        return this.readThroughDeviceCache(subject);
    }

    noteDeviceGroupVersionChange(
        organizationId: string,
        externalIds?: readonly string[]
    ): void {
        this.orgMaps.noteVersionChange(organizationId, externalIds);
    }

    noteDeviceGroupsChanged(
        organizationId: string,
        externalIds: readonly string[]
    ): void {
        this.orgMaps.noteDevicesChanged(organizationId, externalIds);
        for (const id of externalIds) this.deviceGroupsCache.delete(id);
    }

    forgetOrganizationDeviceGroups(organizationId: string): void {
        this.orgMaps.forget(organizationId);
    }

    hasOrganizationDeviceGroups(organizationId: string): boolean {
        return this.orgMaps.has(organizationId);
    }

    // Else a re-admitted device could read its old groups.
    forgetDeviceGroups(externalId: string): void {
        this.deviceGroupsCache.delete(externalId);
    }

    deviceGroupCacheSize(): number {
        return this.orgMaps.size + this.deviceGroupsCache.size;
    }

    private async readThroughDeviceCache(
        subject: DeviceGroupSubject
    ): Promise<DeviceGroup[]> {
        const {organizationId, externalId} = subject;
        const version =
            identityAccess.getDeviceGroupMetadataVersion(organizationId);
        const cached = this.deviceGroupsCache.get(externalId);
        if (cached?.orgId === organizationId && cached.orgVersion === version) {
            incrementCounter('device_group_metadata_cache_hits_total');
            return cached.groups;
        }
        incrementCounter('device_group_metadata_cache_misses_total');
        const groups = await this.readOneGroups(subject, version);
        // Version from before the read, so a read that crossed a change is redone.
        this.deviceGroupsCache.set(externalId, {
            orgId: organizationId,
            orgVersion: version,
            groups
        });
        return groups;
    }

    // Concurrent reads of one device share a read. The version is in the key so
    // a read after a group change never joins one that started before it.
    private readOneGroups(
        subject: DeviceGroupSubject,
        version: number
    ): Promise<DeviceGroup[]> {
        const {organizationId, externalId} = subject;
        return this.deviceGroupReads.run(
            JSON.stringify([organizationId, externalId, version]),
            () => this.lookupDeviceGroups(organizationId, externalId)
        );
    }

    // Groups of one device, read together with every other device of the same
    // organization asked for in this event-loop turn.
    async lookupDeviceGroups(
        organizationId: string,
        externalId: string
    ): Promise<DeviceGroup[]> {
        const lookup = await this.loader.load(organizationId, externalId);
        if (!lookup.found) {
            throw Object.assign(new Error('Device not found in organization'), {
                code: 'DEVICE_GROUPS_DEVICE_NOT_FOUND'
            });
        }
        return lookup.groups;
    }

    async loadDeviceGroupMapPage(
        organizationId: string,
        afterDeviceId: number | null
    ): Promise<DeviceGroupMapRow[]> {
        const result = await postgres.callMethod(
            'organization.fn_group_device_map_page',
            {
                p_organization_id: organizationId,
                p_after_device_id: afterDeviceId,
                p_limit: DEVICE_GROUP_MAP_PAGE_LIMIT
            }
        );
        return parseMapRows(result?.rows);
    }

    private async loadDeviceGroups(
        organizationId: string,
        externalIds: readonly string[]
    ): Promise<ReadonlyMap<string, DeviceGroupsLookup>> {
        if (externalIds.length === 1) {
            return await this.loadOneDeviceGroups(
                organizationId,
                externalIds[0]
            );
        }
        const result = await postgres.callMethod(
            'organization.fn_group_find_by_devices',
            {
                p_organization_id: organizationId,
                p_external_ids: [...externalIds]
            }
        );
        return parseBatchRows(result?.rows, externalIds);
    }

    // One device keeps the single-member function and its errors.
    private async loadOneDeviceGroups(
        organizationId: string,
        externalId: string
    ): Promise<ReadonlyMap<string, DeviceGroupsLookup>> {
        const result = await postgres.callMethod(
            'organization.fn_group_find_by_member',
            {
                p_organization_id: organizationId,
                p_subject_type: 'device',
                p_subject_id: externalId
            }
        );
        return new Map([
            [externalId, {found: true, groups: parseGroups(result?.rows ?? [])}]
        ]);
    }
}

export function readDeviceGroups(subject: DeviceGroupSubject) {
    return readyDeviceGroupLookup().readDeviceGroups(subject);
}

export function noteDeviceGroupVersionChange(
    organizationId: string,
    externalIds?: readonly string[]
) {
    return readyDeviceGroupLookup().noteDeviceGroupVersionChange(
        organizationId,
        externalIds
    );
}

export function noteDeviceGroupsChanged(
    organizationId: string,
    externalIds: readonly string[]
) {
    return readyDeviceGroupLookup().noteDeviceGroupsChanged(
        organizationId,
        externalIds
    );
}

export function forgetOrganizationDeviceGroups(organizationId: string) {
    return readyDeviceGroupLookup().forgetOrganizationDeviceGroups(
        organizationId
    );
}

export function hasOrganizationDeviceGroups(organizationId: string) {
    return readyDeviceGroupLookup().hasOrganizationDeviceGroups(organizationId);
}

export function forgetDeviceGroups(externalId: string) {
    return readyDeviceGroupLookup().forgetDeviceGroups(externalId);
}

export function deviceGroupCacheSize() {
    return readyDeviceGroupLookup().deviceGroupCacheSize();
}

export function lookupDeviceGroups(organizationId: string, externalId: string) {
    return readyDeviceGroupLookup().lookupDeviceGroups(
        organizationId,
        externalId
    );
}

export function loadDeviceGroupMapPage(
    organizationId: string,
    afterDeviceId: number | null
) {
    return readyDeviceGroupLookup().loadDeviceGroupMapPage(
        organizationId,
        afterDeviceId
    );
}
