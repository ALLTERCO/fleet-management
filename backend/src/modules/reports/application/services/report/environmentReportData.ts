// Data layer for the environment report. Resolves the caller's scope and window
// (mirroring buildEnergyReportData's guards: org, dashboard ownership, scope
// read, device map), reads the 15-minute sensor rollup the dashboard uses
// (device_sensor.fn_numeric_history via SensorRepository — one fan-out per
// kind, source-filtered), then hands the readings to the pure composer for the
// section-tagged rows. Sourcing readings here (not through Sensor.Query) keeps
// the report self-contained the same way the energy report reads its repos
// directly.

import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../../platform/config';
import {GRANULARITY_MAP} from '../../../../../platform/config/energy';
import * as PostgresProvider from '../../../../../platform/database/PostgresProvider';
import {requireOrganizationId} from '../../../../../platform/rpc/scope';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {resolveReportPeriod} from '../../../../../platform/shared/services/reportPeriod';
import {runBoundedParallel} from '../../../../../platform/shared/services/runBoundedParallel';
import {
    ENVIRONMENT_REPORT_READING_KINDS,
    type EnvironmentReportReadingKind,
    type ReportGenerateEnvironmentParams
} from '../../../../../types/api/report';
import {
    type SensorBucket,
    type SensorQueryRow,
    type SensorSource,
    sensorSourceAccepted
} from '../../../../../types/api/sensor';
import {DevicesReportReadFacade} from '../../../../devices/public/facade/devices.reportRead.facade';
import {SensorRepository} from '../../../../energy/adapters/repositories/sensorRepository';
import {EnergyReportReadFacade} from '../../../../energy/public/facade/energy.reportRead.facade';
import {PlacesDashboardsFacade} from '../../../../places-dashboards/public/facade/placesDashboards.facade';
import {
    assertDashboardOwnedBySender,
    reportTimezoneFor,
    resolveScopeOnlyForEnergyReport
} from './energyEngineHelpers';
import {
    assertExactlyOneRange,
    deviceDisplayName,
    type ScopeResult,
    scopeShellyIDs
} from './engineHelpers';
import {composeEnvironmentReportRows} from './environmentReportSections';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {
    SensorEventsRow,
    SensorNumericRow
} from '../../../../energy/public/types/energy.reportRead.types';
import type {EnvironmentReportRow} from '../../utils/report/environmentReportRow';
import type {
    EnvironmentEvent,
    EnvironmentReading
} from '../../utils/report/environmentReportStats';

// Same OOM ceiling as Sensor.Query — one shared row cap for the sensor fan-out.
const MAX_READINGS = tuning.energy.queryRowLimit;

// Fail a slow kind fast and bound TimescaleDB parallelism — same knobs as the
// Sensor.Query handler.
const KIND_QUERY_CONCURRENCY = 4;
const KIND_QUERY_TIMEOUT_MS = 60_000;

export interface EnvironmentReportData {
    rows: EnvironmentReportRow[];
    scope: ScopeResult;
    shellyIDs: string[];
    sensorCount: number;
    fromDate: Date;
    toDate: Date;
    fromLabel: string;
    toLabel: string;
    granularity: string;
    bucket: string;
    rowCount: number;
}

interface BuildEnvironmentReportDataRequest {
    params: ReportGenerateEnvironmentParams;
    sender: Caller;
}

export interface EnvironmentReportDataBuilderContract {
    buildEnvironmentReportData(
        request: BuildEnvironmentReportDataRequest
    ): Promise<EnvironmentReportData>;
}

@Injectable()
export class EnvironmentReportDataBuilder
    implements EnvironmentReportDataBuilderContract
{
    private readonly logger = getLogger('environmentReportData');

    public constructor(
        private readonly sensors: SensorRepository,
        private readonly placesDashboards: PlacesDashboardsFacade,
        private readonly energyRead: EnergyReportReadFacade,
        private readonly devicesRead: DevicesReportReadFacade
    ) {}

    public async buildEnvironmentReportData(
        request: BuildEnvironmentReportDataRequest
    ): Promise<EnvironmentReportData> {
        assertExactlyOneRange(request.params);
        const orgId = requireOrganizationId(request.sender, {
            organizationId: (request.params as {organizationId?: string})
                .organizationId
        });
        // Gate first — dashboard settings carry no org column, so a crafted id could
        // otherwise read another tenant's report configuration.
        await assertDashboardOwnedBySender(
            this.placesDashboards,
            request.params.dashboardId,
            request.sender,
            orgId
        );
        const timezone = await reportTimezoneFor(
            orgId,
            request.params.timezone
        );
        const {shellyIDs, scope} = await resolveReportDevices(request, orgId);
        const {internalIds, deviceMap} = await resolveDeviceMap(shellyIDs);
        const range = envReportRange(request.params, timezone);
        const bucket = envReportBucket(request.params);

        const readings = await this.readEnvironmentReadings({
            orgId,
            internalIds,
            deviceMap,
            shellyIDs,
            sender: request.sender,
            source: request.params.source ?? null,
            kinds: request.params.kinds ?? [
                ...ENVIRONMENT_REPORT_READING_KINDS
            ],
            from: range.fromDate,
            to: range.toDate,
            bucket
        });
        const events = await this.readEnvironmentEvents({
            orgId,
            internalIds,
            deviceMap,
            shellyIDs,
            sender: request.sender,
            from: range.fromDate,
            to: range.toDate
        });

        const rows = composeEnvironmentReportRows({
            readings,
            events,
            from: range.fromDate,
            to: range.toDate,
            bucket,
            sensorCount: shellyIDs.length,
            sectionsEnabled: request.params.sections_enabled,
            sensorLabel: ({device, shellyID}) =>
                device > 0
                    ? deviceDisplayName(device, deviceMap)
                    : (shellyID ?? '')
        });

        return {
            rows,
            scope,
            shellyIDs,
            sensorCount: shellyIDs.length,
            fromDate: range.fromDate,
            toDate: range.toDate,
            fromLabel: range.fromLabel,
            toLabel: range.toLabel,
            granularity: request.params.granularity ?? 'hour',
            bucket,
            rowCount: rows.length
        };
    }

    // One fn_numeric_history read per kind, bounded and fail-fast: a DB error on any
    // kind fails the report loudly rather than dropping a silent partial section.
    private async readEnvironmentReadings(
        req: ReadEnvironmentReadingsRequest
    ): Promise<EnvironmentReading[]> {
        if (req.internalIds.length === 0) return [];
        const repo = this.sensors;
        if (req.shellyIDs.some((id) => id.startsWith('vdev_'))) {
            const response = await this.devicesRead.handleSensorQuery(
                {
                    from: req.from.toISOString(),
                    to: req.to.toISOString(),
                    devices: [...req.shellyIDs],
                    kinds: [...req.kinds],
                    bucket: req.bucket as SensorBucket,
                    ...(req.source ? {source: req.source as SensorSource} : {})
                },
                req.sender,
                await this.energyRead.defaultEnergyRepository(),
                repo
            );
            return response.items.filter((row) =>
                sensorSourceAccepted(row.source, req.source)
            );
        }
        const tasks = req.kinds.map((kind) => () => queryKind(repo, kind, req));
        const settled = await runBoundedParallel({
            tasks,
            run: (task) => task(),
            concurrency: KIND_QUERY_CONCURRENCY,
            perTaskTimeoutMs: KIND_QUERY_TIMEOUT_MS,
            label: 'environment-report',
            failFast: true
        });
        const rows = settled
            .filter(
                (r): r is PromiseFulfilledResult<EnvironmentReading[]> =>
                    r.status === 'fulfilled'
            )
            .flatMap((r) => r.value);
        if (rows.length > MAX_READINGS) {
            this.logger.warn(
                'environment report readings %d exceed cap %d',
                rows.length,
                MAX_READINGS
            );
            throw RpcError.Domain('ValidationFailed', {
                message: `Result too large (${rows.length} readings). Use a coarser granularity or shorter range.`,
                field: 'range',
                details: {rowCount: rows.length, limit: MAX_READINGS}
            });
        }
        return rows;
    }

    // Discrete events for the presence + safety sections. One fn_events_query read
    // (all kinds), newest-first, bounded and fail-loud like the numeric fan-out — a
    // silent truncation would undercount activity and miss the latest safety state.
    private async readEnvironmentEvents(req: {
        orgId: string | null;
        internalIds: readonly number[];
        deviceMap: Map<number, string>;
        shellyIDs: readonly string[];
        sender: Caller;
        from: Date;
        to: Date;
    }): Promise<EnvironmentEvent[]> {
        if (req.internalIds.length === 0) return [];
        const repo = this.sensors;
        if (req.shellyIDs.some((id) => id.startsWith('vdev_'))) {
            const response = await this.devicesRead.handleSensorEvents(
                {
                    from: req.from.toISOString(),
                    to: req.to.toISOString(),
                    devices: [...req.shellyIDs],
                    limit: MAX_READINGS + 1
                },
                req.sender,
                repo,
                PostgresProvider.resolveDeviceIds
            );
            if (response.items.length > MAX_READINGS) {
                throw RpcError.Domain('ValidationFailed', {
                    message: `Result too large (${response.items.length} events). Use a shorter range.`,
                    field: 'range'
                });
            }
            return response.items.map((row) => ({
                ts: row.ts,
                device: row.device,
                shellyID: row.shellyID,
                kind: row.kind,
                state: row.state,
                source: row.source
            }));
        }
        const rows = await repo.queryEvents({
            organizationId: req.orgId,
            internalIds: req.internalIds,
            kind: null,
            from: req.from,
            to: req.to,
            // +1 detects overflow; a truncated event set would silently mislead.
            limit: MAX_READINGS + 1
        });
        if (rows.length > MAX_READINGS) {
            this.logger.warn(
                'environment report events %d exceed cap %d',
                rows.length,
                MAX_READINGS
            );
            throw RpcError.Domain('ValidationFailed', {
                message: `Result too large (${rows.length} events). Use a shorter range.`,
                field: 'range',
                details: {rowCount: rows.length, limit: MAX_READINGS}
            });
        }
        return rows.map((r) => toEvent(r, req.deviceMap));
    }
}

// An explicit device allowlist (the dashboard's on-screen filter) wins over
// scope; either way the devices are access-filtered before any data is read.
async function resolveReportDevices(
    request: BuildEnvironmentReportDataRequest,
    orgId: string
): Promise<{shellyIDs: string[]; scope: ScopeResult}> {
    return request.params.devices?.length
        ? await resolveDeviceAllowlist(request.params.devices, request.sender)
        : await resolveScopeOnlyForEnergyReport(
              request.params.scope,
              request.sender,
              orgId
          );
}

// Access-filter a caller-supplied device list (mirrors the scope path's
// filtering) so a spoofed shellyID can never read another tenant's sensors.
async function resolveDeviceAllowlist(
    devices: readonly string[],
    sender: Caller
): Promise<{shellyIDs: string[]; scope: ScopeResult}> {
    const scope = await scopeShellyIDs([...devices], sender);
    return {shellyIDs: scope.shellyIDs, scope};
}

async function resolveDeviceMap(
    shellyIDs: readonly string[]
): Promise<{internalIds: number[]; deviceMap: Map<number, string>}> {
    const {internalIds, idMap} = await PostgresProvider.resolveDeviceIds([
        ...shellyIDs
    ]);
    if (!internalIds.length) throw RpcError.NotFound('device_ids');
    return {
        internalIds,
        deviceMap: new Map(Object.entries(idMap).map(([k, v]) => [+k, v]))
    };
}

interface EnvironmentReportRange {
    fromDate: Date;
    toDate: Date;
    fromLabel: string;
    toLabel: string;
}

// Resolve the report window: a named `period` (tz-aware, server-resolved) wins,
// else the explicit from/to. Same rule as the energy report.
function envReportRange(
    params: ReportGenerateEnvironmentParams,
    timezone: string | null
): EnvironmentReportRange {
    const {fromDate, toDate} = params.period
        ? resolvedPeriodRange(params, timezone)
        : {
              fromDate: new Date(params.from ?? ''),
              toDate: new Date(params.to ?? '')
          };
    if (
        !Number.isFinite(fromDate.getTime()) ||
        !Number.isFinite(toDate.getTime())
    ) {
        throw RpcError.InvalidParams('from/to must be ISO timestamps');
    }
    if (toDate.getTime() <= fromDate.getTime()) {
        throw RpcError.InvalidParams('to must be after from');
    }
    return {
        fromDate,
        toDate,
        fromLabel: utcDateLabel(fromDate),
        toLabel: utcDateLabel(toDate)
    };
}

function resolvedPeriodRange(
    params: ReportGenerateEnvironmentParams,
    timezone: string | null
): {fromDate: Date; toDate: Date} {
    if (!params.period) throw RpcError.InvalidParams('period is required');
    const {from, to} = resolveReportPeriod(
        params.period,
        new Date(),
        timezone,
        {
            billingDay: params.billing_day
        }
    );
    return {fromDate: from, toDate: to};
}

function utcDateLabel(value: Date): string {
    return `${value.toISOString().slice(0, 10)} UTC`;
}

// Bucket for the sensor read. Defaults to hourly — readable without coarsening
// the forever 15-minute rollup, matching Sensor.Query's default granularity.
function envReportBucket(params: ReportGenerateEnvironmentParams): string {
    const bucket = GRANULARITY_MAP[params.granularity ?? 'hour'];
    if (!bucket) throw RpcError.InvalidParams('Invalid granularity');
    return bucket;
}

interface ReadEnvironmentReadingsRequest {
    orgId: string | null;
    internalIds: readonly number[];
    deviceMap: Map<number, string>;
    shellyIDs: readonly string[];
    sender: Caller;
    source: string | null;
    kinds: readonly EnvironmentReportReadingKind[];
    from: Date;
    to: Date;
    bucket: string;
}

async function queryKind(
    repo: SensorRepository,
    kind: EnvironmentReportReadingKind,
    req: ReadEnvironmentReadingsRequest
): Promise<EnvironmentReading[]> {
    const rows = await repo.queryNumeric({
        organizationId: req.orgId,
        internalIds: req.internalIds,
        kind,
        source: req.source,
        from: req.from,
        to: req.to,
        bucket: req.bucket,
        // +1 detects overflow; the merged cap is enforced after the fan-out.
        limit: MAX_READINGS + 1
    });
    // This path reads the repository directly, so it applies the ambient rule
    // itself; Sensor.Query applies the same one for the virtual-device path.
    return rows
        .map((r) => toReading(kind, r, req.deviceMap))
        .filter((r) => sensorSourceAccepted(r.source, req.source));
}

function toEvent(
    r: SensorEventsRow,
    deviceMap: Map<number, string>
): EnvironmentEvent {
    return {
        ts: toIso(r.ts),
        device: r.device_id,
        shellyID: deviceMap.get(r.device_id) ?? null,
        kind: r.kind,
        state: r.state,
        source: r.source
    };
}

// fn_numeric_history is called per kind, so the reading's kind is the loop kind.
function toReading(
    kind: string,
    r: SensorNumericRow,
    deviceMap: Map<number, string>
): SensorQueryRow {
    return {
        bucket: toIso(r.bucket),
        device: r.device_id,
        shellyID: deviceMap.get(r.device_id) ?? null,
        kind,
        source: r.source,
        channel: r.channel,
        sampleCount: toNum(r.sample_count),
        value: toNum(r.avg_value),
        min: r.min_value == null ? null : toNum(r.min_value),
        max: r.max_value == null ? null : toNum(r.max_value)
    };
}

function toIso(bucket: unknown): string {
    if (bucket instanceof Date) return bucket.toISOString();
    if (typeof bucket === 'string') return bucket;
    return String(bucket);
}

function toNum(v: unknown): number {
    return typeof v === 'number' ? v : Number(v ?? 0);
}
