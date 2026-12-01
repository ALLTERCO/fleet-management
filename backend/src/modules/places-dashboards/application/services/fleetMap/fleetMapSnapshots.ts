import {
    type FleetMapAlertPin,
    type FleetMapAlertSnapshot,
    type FleetMapEnergyPin,
    type FleetMapEnergySnapshot,
    type FleetMapSignalPin,
    type FleetMapSignalSnapshot
} from '@contracts/fleetMap';
import {DevicesRegistryFacade} from '@modules/devices/public/facade/devices.registry.facade';
import {DevicesReportReadFacade} from '@modules/devices/public/facade/devices.reportRead.facade';
import {Injectable} from '@nestjs/common';
import {callMethod} from '@platform/database/PostgresProvider';
import {getLogger} from '@platform/shared/services/logging/logger';

import {
    avgSignalHealth,
    isSeverity,
    nowIso,
    readCache,
    rollUpLocationAlerts,
    SEVERITY_RANK,
    writeCache
} from '../../utils/placesDashboardsFleetMapSnapshots.util';
import {alertNeedsAttention} from '../ports/alertStates.slot';
import {sumLiveLoad} from '../ports/liveLoad.slot';

import type {LiveDevice} from '@modules/devices/public/types/devices.device.types';
import type {Caller} from '@platform/rpc/Caller';
import type {
    CacheEntry,
    OpenAlertBucket
} from '../../types/placesDashboardsFleetMapSnapshots.types';

const LOCATION_LIST_LIMIT = 10_000;
const ALERT_LIST_LIMIT = 10_000;

/** The fleet map's per-location pin snapshots, cached for a few seconds per organization. */
@Injectable()
export class FleetMapSnapshots {
    constructor(
        private readonly devicesRegistry: DevicesRegistryFacade,
        private readonly devicesRead: DevicesReportReadFacade
    ) {}

    private readonly fleetMapLogger = getLogger('fleetMap');

    readonly #energyCache = new Map<
        string,
        CacheEntry<FleetMapEnergySnapshot>
    >();
    readonly #signalCache = new Map<
        string,
        CacheEntry<FleetMapSignalSnapshot>
    >();
    readonly #alertCache = new Map<string, CacheEntry<FleetMapAlertSnapshot>>();

    /** Live load per place the caller may see. */
    public async energy(
        orgId: string,
        sender: Caller
    ): Promise<FleetMapEnergySnapshot> {
        // Only unrestricted callers use the shared per-org cache; restricted ones skip it
        const unrestricted = sender.hasUnrestrictedDeviceRead();
        if (unrestricted) {
            const cached = readCache(this.#energyCache, orgId);
            if (cached) return cached;
        }

        const locations = await this.listLocations(
            orgId,
            await sender.accessibleLocationIds()
        );
        const byLocation = await FleetMapSnapshots.visibleDevicesByLocation(
            sender,
            await FleetMapSnapshots.devicesForLocations(
                orgId,
                locations,
                this.devicesRegistry,
                this.devicesRead
            ),
            unrestricted
        );
        const pins: FleetMapEnergyPin[] = locations.map((loc) => ({
            locationId: loc.id,
            currentLoadWatts: sumLiveLoad(byLocation.get(loc.id) ?? []),
            baselineWatts: null
        }));
        const snapshot: FleetMapEnergySnapshot = {pins, asOf: nowIso()};
        if (unrestricted) writeCache(this.#energyCache, orgId, snapshot);
        return snapshot;
    }

    /** Signal health per place the caller may see. */
    public async signal(
        orgId: string,
        sender: Caller
    ): Promise<FleetMapSignalSnapshot> {
        const unrestricted = sender.hasUnrestrictedDeviceRead();
        if (unrestricted) {
            const cached = readCache(this.#signalCache, orgId);
            if (cached) return cached;
        }

        const locations = await this.listLocations(
            orgId,
            await sender.accessibleLocationIds()
        );
        const byLocation = await FleetMapSnapshots.visibleDevicesByLocation(
            sender,
            await FleetMapSnapshots.devicesForLocations(
                orgId,
                locations,
                this.devicesRegistry,
                this.devicesRead
            ),
            unrestricted
        );
        const pins: FleetMapSignalPin[] = locations.map((loc) => {
            const devices = byLocation.get(loc.id) ?? [];
            return {
                locationId: loc.id,
                signalHealth: avgSignalHealth(devices),
                deviceCount: devices.length
            };
        });
        const snapshot: FleetMapSignalSnapshot = {pins, asOf: nowIso()};
        if (unrestricted) writeCache(this.#signalCache, orgId, snapshot);
        return snapshot;
    }

    /** Open alerts per place the caller may see. */
    public async alert(
        orgId: string,
        sender: Caller
    ): Promise<FleetMapAlertSnapshot> {
        const unrestricted = sender.hasUnrestrictedDeviceRead();
        if (unrestricted) {
            const cached = readCache(this.#alertCache, orgId);
            if (cached) return cached;
        }

        const pins = await this.aggregateAlertsByLocation(
            orgId,
            unrestricted ? null : sender,
            await sender.accessibleLocationIds()
        );
        const snapshot: FleetMapAlertSnapshot = {pins, asOf: nowIso()};
        if (unrestricted) writeCache(this.#alertCache, orgId, snapshot);
        return snapshot;
    }

    // A pin exists only for a place the caller may see; null keeps every place.
    private async listLocations(
        orgId: string,
        allowedIds: number[] | null
    ): Promise<LocationRow[]> {
        // SQL binder fills only NULL-default args; omitting p_roots_only drops every map pin
        const {rows} = await callMethod('organization.fn_location_list', {
            p_organization_id: orgId,
            p_roots_only: false,
            p_include_summary: false,
            p_limit: LOCATION_LIST_LIMIT,
            p_offset: 0,
            p_allowed_ids: allowedIds
        });
        const list = (rows ?? []) as Array<{id?: number}>;
        if (list.length >= LOCATION_LIST_LIMIT) {
            this.fleetMapLogger.warn(
                'listLocations hit limit=%d for org %s — map data may be incomplete',
                LOCATION_LIST_LIMIT,
                orgId
            );
        }
        return list
            .map((r) => ({id: r.id}))
            .filter((r): r is LocationRow => typeof r.id === 'number');
    }

    private async aggregateAlertsByLocation(
        orgId: string,
        restrictTo: Caller | null,
        allowedLocationIds: number[] | null
    ): Promise<FleetMapAlertPin[]> {
        const {rows} = await callMethod(
            'notifications.fn_alert_instance_list',
            {
                p_organization_id: orgId,
                p_state: null,
                p_severity: null,
                p_rule_id: null,
                p_source_type: null,
                p_source_id: null,
                p_location_ids: null,
                p_group_ids: null,
                p_tag_ids: null,
                p_query: null,
                p_limit: ALERT_LIST_LIMIT,
                p_offset: 0
            }
        );
        const alertRows = rows ?? [];
        if (alertRows.length >= ALERT_LIST_LIMIT) {
            this.fleetMapLogger.warn(
                'aggregateAlertsByLocation hit limit=%d for org %s — alert map may be incomplete',
                ALERT_LIST_LIMIT,
                orgId
            );
        }

        const openByDevice = new Map<string, OpenAlertBucket>();
        for (const raw of alertRows) {
            const r = raw as AlertRow;
            if (!isOpenState(r.state)) continue;
            if (r.source_subject_type !== 'device') continue;
            if (!r.source_subject_id) continue;
            const sev = isSeverity(r.severity) ? r.severity : null;
            const bucket = openByDevice.get(r.source_subject_id) ?? {
                count: 0,
                top: null,
                oldest: null
            };
            bucket.count += 1;
            if (
                sev &&
                (!bucket.top || SEVERITY_RANK[sev] > SEVERITY_RANK[bucket.top])
            ) {
                bucket.top = sev;
            }
            if (
                r.active_since &&
                (!bucket.oldest || r.active_since < bucket.oldest)
            ) {
                bucket.oldest = r.active_since;
            }
            openByDevice.set(r.source_subject_id, bucket);
        }

        // Drop alerts on devices a restricted caller cannot see; null keeps every device
        if (restrictTo) {
            const accessible = await restrictTo.filterAccessibleDevices([
                ...openByDevice.keys()
            ]);
            for (const id of [...openByDevice.keys()]) {
                if (!accessible.has(id)) openByDevice.delete(id);
            }
        }

        const locations = await this.listLocations(orgId, allowedLocationIds);
        const shellyIDsByLocation =
            await this.devicesRead.resolveLocationShellyIDs(
                orgId,
                locations.map((l) => l.id)
            );
        return locations.map((loc) =>
            rollUpLocationAlerts(
                loc.id,
                shellyIDsByLocation.get(loc.id) ?? [],
                openByDevice
            )
        );
    }

    private static async devicesForLocations(
        orgId: string,
        locations: readonly LocationRow[],
        devicesRegistry: DevicesRegistryFacade,
        devicesRead: DevicesReportReadFacade
    ): Promise<Map<number, LiveDevice[]>> {
        const shellyIDsByLocation = await devicesRead.resolveLocationShellyIDs(
            orgId,
            locations.map((l) => l.id)
        );
        const devicesByLocation = new Map<number, LiveDevice[]>();
        for (const loc of locations) {
            const shellyIDs = shellyIDsByLocation.get(loc.id) ?? [];
            devicesByLocation.set(
                loc.id,
                FleetMapSnapshots.liveDevices(shellyIDs, devicesRegistry)
            );
        }
        return devicesByLocation;
    }

    // Limit each location's devices to the caller's accessible subset; null keeps all
    private static async visibleDevicesByLocation(
        sender: Caller,
        byLocation: Map<number, LiveDevice[]>,
        unrestricted: boolean
    ): Promise<Map<number, LiveDevice[]>> {
        if (unrestricted) return byLocation;
        const allIds = [...byLocation.values()].flatMap((devices) =>
            devices.map((d) => d.shellyID)
        );
        const accessible = await sender.filterAccessibleDevices(allIds);
        const visible = new Map<number, LiveDevice[]>();
        for (const [loc, devices] of byLocation) {
            visible.set(
                loc,
                devices.filter((d) => accessible.has(d.shellyID))
            );
        }
        return visible;
    }

    private static liveDevices(
        shellyIDs: readonly string[],
        devicesRegistry: DevicesRegistryFacade
    ): LiveDevice[] {
        return shellyIDs
            .map((s) => devicesRegistry.getDevice(s))
            .filter((d) => d != null);
    }
}

interface LocationRow {
    id: number;
}

interface AlertRow {
    state?: string;
    severity?: string;
    active_since?: string | null;
    source_subject_type?: string;
    source_subject_id?: string;
}

// Alert states come from alerts-notifications via the alert-states port, so readers agree
const isOpenState = alertNeedsAttention;
