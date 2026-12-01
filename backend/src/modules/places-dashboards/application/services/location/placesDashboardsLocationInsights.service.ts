import {LOCATION_EVENT_REPLAY_PARAMS} from '@contracts/location';
import {LocationSignalHeatmapParamsDto} from '@contracts/location.params.dto';
import {DevicesRegistryFacade} from '@modules/devices/public/facade/devices.registry.facade';
import {IdentityAccessFacade} from '@modules/identity-access/public/facade/identityAccess.facade';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {queryRows} from '@platform/database/PostgresProvider';
import {eventReplayCache} from '@platform/redis/services/redisServices.service';
import {requireOrganizationId} from '@platform/rpc/scope';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';

import {
    buildTripPaths,
    type EventReplayRow
} from '../../../../device-connection/application/utils/eventReplay';
import {buildSignalHeatmap} from '../../utils/locationHeatmap';

import type {Caller} from '@platform/rpc/Caller';
import type {DeviceAtLocation} from '../../types/placesDashboardsLocationHeatmap.types';

// Live PG path for event-replay. Wrapped by eventReplayCache for L2 (org-keyed; scoped callers bypass).
async function runEventReplayQuery(
    orgId: string,
    p: {from: string; to: string; eventTypes?: string[]},
    maxDevices: number,
    allowedLocationIds: number[] | null
): Promise<{trips: ReturnType<typeof buildTripPaths>}> {
    const args: unknown[] = [orgId, p.from, p.to];
    let eventFilter = '';
    if (p.eventTypes && p.eventTypes.length > 0) {
        args.push(p.eventTypes);
        eventFilter = ` AND a.event_type = ANY($${args.length})`;
    }
    let scopeFilter = '';
    if (allowedLocationIds !== null) {
        args.push(allowedLocationIds);
        scopeFilter = ` AND l.id = ANY($${args.length}::int[])`;
    }
    args.push(tuning.device.eventReplayMaxRows);
    const limitPlaceholder = `$${args.length}`;

    const rows = await queryRows<{
        shelly_id: string;
        ts_epoch: number | string;
        lat: number;
        lng: number;
    }>(
        `SELECT a.shelly_id,
                EXTRACT(EPOCH FROM a.ts) AS ts_epoch,
                (l.geo->>'lat')::float8 AS lat,
                (l.geo->>'lng')::float8 AS lng
           FROM logging.audit_log a
           JOIN organization.location_assignments la
             ON la.subject_type = 'device'
            AND la.organization_id = $1
           JOIN device.list dl
             ON dl.organization_id = la.organization_id
            AND dl.id = la.device_id
            AND dl.external_id = a.shelly_id
           JOIN organization.locations l
             ON l.id = la.location_id
            AND l.organization_id = la.organization_id
          WHERE a.organization_id = $1
            AND a.ts >= $2 AND a.ts < $3
            AND a.shelly_id IS NOT NULL
            AND l.geo IS NOT NULL
            AND l.geo ? 'lat'
            AND l.geo ? 'lng'${eventFilter}${scopeFilter}
          ORDER BY a.shelly_id, a.ts
          LIMIT ${limitPlaceholder}`,
        args
    );

    const replayRows: EventReplayRow[] = rows.map((r) => ({
        shellyID: r.shelly_id,
        tsEpoch: Number(r.ts_epoch),
        lat: r.lat,
        lng: r.lng
    }));
    return {trips: buildTripPaths(replayRows, maxDevices)};
}

/** What PlacesDashboardsLocationInsightsService offers its takers. */
interface PlacesDashboardsLocationInsightsServiceContract
    extends Pick<
        PlacesDashboardsLocationInsightsService,
        'signalHeatmap' | 'eventReplay'
    > {}

@Injectable()
export class PlacesDashboardsLocationInsightsService
    implements PlacesDashboardsLocationInsightsServiceContract
{
    public constructor(
        private readonly identityAccess: IdentityAccessFacade,
        private readonly devicesRegistry: DevicesRegistryFacade
    ) {}

    public async signalHeatmap(
        p: LocationSignalHeatmapParamsDto,
        sender: Caller
    ) {
        const orgId = requireOrganizationId(sender, p);
        const scope =
            await this.identityAccess.readableResourceAllowlistsAsync(sender);
        const args: unknown[] = [orgId];
        let scopeFilter = '';
        if (scope.locations !== null) {
            args.push(scope.locations);
            scopeFilter = ` AND l.id = ANY($${args.length}::int[])`;
        }
        const rows = await queryRows<{
            shelly_id: string;
            lat: number;
            lng: number;
        }>(
            `SELECT dl.external_id AS shelly_id,
                    (l.geo->>'lat')::float8 AS lat,
                    (l.geo->>'lng')::float8 AS lng
               FROM organization.location_assignments la
               JOIN device.list dl
                 ON dl.organization_id = la.organization_id
                AND dl.id = la.device_id
               JOIN organization.locations l
                 ON l.id = la.location_id
                AND l.organization_id = la.organization_id
              WHERE la.organization_id = $1
                AND la.subject_type = 'device'
                AND l.geo IS NOT NULL
                AND l.geo ? 'lat'
                AND l.geo ? 'lng'${scopeFilter}`,
            args
        );
        const candidates: DeviceAtLocation[] = [];
        for (const row of rows) {
            const device = this.devicesRegistry.getDevice(row.shelly_id);
            const rssi =
                typeof device?.status?.wifi?.rssi === 'number'
                    ? (device.status.wifi.rssi as number)
                    : null;
            candidates.push({
                shellyID: row.shelly_id,
                rssi,
                lat: row.lat,
                lng: row.lng
            });
        }
        return {points: buildSignalHeatmap(candidates)};
    }

    public async eventReplay(params: unknown, sender: Caller) {
        const p = validateOrThrow<{
            organizationId?: string;
            from: string;
            to: string;
            eventTypes?: string[];
            maxDevices?: number;
        }>(params, LOCATION_EVENT_REPLAY_PARAMS);
        const orgId = requireOrganizationId(sender, p);
        const maxDevices = p.maxDevices ?? 200;
        const scope =
            await this.identityAccess.readableResourceAllowlistsAsync(sender);

        // L2 cache is org-keyed — only safe for org-wide callers; scoped callers bypass.
        if (scope.locations !== null) {
            return runEventReplayQuery(orgId, p, maxDevices, scope.locations);
        }
        return eventReplayCache.get(
            orgId,
            {
                from: p.from,
                to: p.to,
                eventTypes: p.eventTypes,
                maxDevices
            },
            () => runEventReplayQuery(orgId, p, maxDevices, null)
        );
    }
}
