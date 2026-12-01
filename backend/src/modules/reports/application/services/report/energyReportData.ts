import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../../platform/config';
import * as PostgresProvider from '../../../../../platform/database/PostgresProvider';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {dateInZone} from '../../../../../platform/shared/services/localTimeInZone';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {
    localMidnightToUtc,
    resolveReportPeriod,
    shiftMonth
} from '../../../../../platform/shared/services/reportPeriod';
import {DevicesReportReadFacade} from '../../../../devices/public/facade/devices.reportRead.facade';
import {GasConversionRepository} from '../../../../energy/adapters/repositories/gasConversionRepository';
import {TariffRepository} from '../../../../energy/adapters/repositories/tariffRepository';
import {EnergyReportReadFacade} from '../../../../energy/public/facade/energy.reportRead.facade';
import {PlacesDashboardsFacade} from '../../../../places-dashboards/public/facade/placesDashboards.facade';
import {VirtualDevicesReadsFacade} from '../../../../virtual-devices/public/facade/virtualDevices.reads.facade';
import {inferPriorWindow} from '../../utils/report/periodDeltas';
import {
    computePvEnergy,
    PV_ENERGY_TAGS,
    type PvConfig,
    type PvEnergyResult,
    type PvMode,
    parsePvConfigRow,
    parsePvMode,
    resolvePvMeters
} from '../../utils/report/pvEnergy';
import {
    type PvRoleRefs,
    pvRefsFromMeters
} from '../../utils/report/pvFromRoles';
import {
    hourFractionOf,
    invertDeviceMap,
    requireEnergyReportOrganization,
    tariffDisplayCurrency,
    totalPriorConsumption
} from '../../utils/report/reportsEnergyReportData.util';
import {
    type EnergyReportRange,
    periodDays
} from '../../utils/report/reportsEnergyReportRange.util';
import {measuredEnergyRange} from '../../utils/report/reportsMeasuredEnergyRange.util';
import {peakDeviceSource} from '../../utils/report/reportsPeakDeviceSource.util';
import {
    assertDashboardOwnedBySender,
    assertExclusiveEnergyReportScope,
    EnergyEngineHelpers,
    reportCurrencyFor,
    reportTimezoneFor,
    resolveLocationIdsForEnergyReport,
    resolveScopeOnlyForEnergyReport,
    unionGridMeterDevices
} from './energyEngineHelpers';
import {
    type BoundedPhaseAggregation,
    type BoundedTimeSeriesAggregation,
    buildBoundedEnergySeries
} from './energyReportBoundedSeries';
import {
    publicIncompleteRanges,
    requireCompleteRollup,
    requireNoIncompleteRanges
} from './energyReportCompleteness';
import {
    buildEnergyCostRows,
    EnergyReportCost,
    type QuantityCoverageInterval,
    resolveQuantityCoverageInterval
} from './energyReportCost';
import {
    EnergyReportFeedIn,
    type EnergyReportFeedInPricing
} from './energyReportFeedIn';
import {EnergyReportMeterBreakdown} from './energyReportMeterBreakdown';
import {EnergyReportTariffPoints} from './energyReportTariffPoints';
import {
    assertExactlyOneRange,
    GRANULARITY_MAP,
    type ScopeResult
} from './engineHelpers';
import {HourlyProfileRepo} from './hourlyProfileRepo';
import {
    createReportCancelPoller,
    type ReportJobContext
} from './reportJobContext';
import {assertReportSafety} from './reportSafety';
import {ScopeBreakdownRepo, type ScopeData} from './scopeBreakdownRepo';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {
    EnergyIncompleteRange,
    EnergyLogicalMeter,
    EnergyLogicalMeterMeaning,
    EnergySyncStatusResponse
} from '../../../../../types/api/energy';
import type {ReportGenerateEnergyParams} from '../../../../../types/api/report';
import type {TariffSpec} from '../../../../../types/api/tariff';
import type {GasConversionDisclosure} from '../../../../energy/public/types/energy.gasConversion.types';
import type {TariffQuantityMetric} from '../../../../energy/public/types/energy.reportRead.types';
import type {
    TariffDemandDeviceSample,
    TariffDemandSample
} from '../../../../energy/public/types/energy.tariffCharges.types';
import type {CostPriceResolver} from '../../utils/report/energyCostEngine';
import type {MeasuredMetrics} from './energyReportMeasured';
import type {FrequencyStats} from './energyReportPowerQuality';
import type {LogicalMeterBreakdown} from './logicalMeterUsage';
import type {RateContext} from './rowEconomics';

type ScopeResolution = Awaited<
    ReturnType<typeof resolveScopeOnlyForEnergyReport>
>;

export interface EnergyReportData {
    orgId: string;
    shellyIDs: string[];
    scope: ScopeResult;
    internalIds: number[];
    deviceMap: Map<number, string>;
    mainMeterSet: Set<string>;
    fromDate: Date;
    toDate: Date;
    priorFrom: Date;
    priorTo: Date;
    currency: string;
    nominalVoltage: number;
    nominalHz: number;
    timezone: string | null;
    priorConsByDevice: Map<number, number>;
    priorTotalCons: number;
    periodDays: number;
    onlineCount: number;
    tariff: TariffSpec | null;
    commodity: TariffQuantityMetric['commodity'];
    billedUnit: TariffQuantityMetric['billedUnit'];
    coverage: QuantityCoverageInterval;
    demandSamples: readonly TariffDemandSample[];
    demandDeviceSamples: readonly TariffDemandDeviceSample[];
    timeSeries: BoundedTimeSeriesAggregation;
    phase: BoundedPhaseAggregation;
    frequency: FrequencyStats;
    measured: MeasuredMetrics;
    hourlyConsumedKWh: readonly number[];
    locationScope: ScopeData;
    groupScope: ScopeData;
    tagScope: ScopeData;
    pv: {mode: PvMode; result: PvEnergyResult} | null;
    meterBreakdown: LogicalMeterBreakdown | null;
    /** Persisted sell/export pricing, kept independent from the import tariff. */
    feedInPricing: EnergyReportFeedInPricing | null;
    /** Exact profile/CV revisions used to turn metered gas into billed energy. */
    gasConversions: readonly GasConversionDisclosure[];
    syncStatus: EnergySyncStatusResponse;
    /** Open incomplete meter-history ranges inside the report period. */
    incompleteRanges: EnergyIncompleteRange[];
    cleanup(): Promise<void>;
}

interface BuildEnergyReportDataRequest {
    params: ReportGenerateEnergyParams;
    sender: Caller;
    /** Present for a background job: carries progress and the cancel marker. */
    context?: ReportJobContext;
}

/** Who, when and what quantity a report covers, before anything expensive is
 *  read. */
interface EnergyReportTarget {
    orgId: string;
    shellyIDs: string[];
    scope: ScopeResult;
    internalIds: number[];
    deviceMap: Map<number, string>;
    timezone: string | null;
    range: EnergyReportRange;
    tariff: TariffSpec | null;
    /** The billed quantity the report will present. */
    quantityMetric: TariffQuantityMetric;
}

type ReportJobEnergyRepo = Awaited<
    ReturnType<EnergyReportReadFacade['reportJobEnergyRepository']>
>;

async function assertNoScopedMeaningBoundary(
    orgId: string,
    internalIds: readonly number[],
    from: Date,
    to: Date,
    energyRead: EnergyReportReadFacade
): Promise<void> {
    const [meters, meanings] = await Promise.all([
        energyRead.listLogicalMeters(orgId, undefined, undefined, from),
        energyRead.listLogicalMeterMeanings(orgId, from, to)
    ]);
    const boundary = scopedMeaningBoundary(
        meters,
        meanings,
        internalIds,
        from,
        to
    );
    if (!boundary) return;
    throw RpcError.Domain('ValidationFailed', {
        field: 'period',
        message:
            `Report range crosses logical-meter meaning revision ${boundary.revision} ` +
            `at ${boundary.effectiveFrom}; split the report at that UTC boundary`
    });
}

export function scopedMeaningBoundary(
    meters: readonly EnergyLogicalMeter[],
    meanings: readonly EnergyLogicalMeterMeaning[],
    internalIds: readonly number[],
    from: Date,
    to: Date
): EnergyLogicalMeterMeaning | null {
    const scope = new Set(internalIds);
    const relevantMeterIds = new Set(
        meters
            .filter((meter) =>
                meter.points.some((point) => scope.has(point.deviceId))
            )
            .map((meter) => meter.id)
    );
    const fromMs = from.getTime();
    const toMs = to.getTime();
    return (
        meanings.find((meaning) => {
            if (
                !relevantMeterIds.has(meaning.meterId) ||
                !meaning.effectiveFrom
            ) {
                return false;
            }
            const at = new Date(meaning.effectiveFrom).getTime();
            return at > fromMs && at < toMs;
        }) ?? null
    );
}

async function resolveEnergyScope(
    request: BuildEnergyReportDataRequest,
    orgId: string
): Promise<ScopeResolution> {
    assertExclusiveEnergyReportScope(request.params);
    if (request.params.locationIds !== undefined) {
        return resolveLocationIdsForEnergyReport(
            request.params.locationIds,
            request.sender,
            orgId
        );
    }
    return resolveScopeOnlyForEnergyReport(
        request.params.scope,
        request.sender,
        orgId
    );
}

// A physical source stays in scope next to a custom device built from it: the
// energy reads leave out only the channels that custom device represents.
async function resolveDeviceMap(
    shellyIDs: readonly string[]
): Promise<{internalIds: number[]; deviceMap: Map<number, string>}> {
    const {internalIds, idMap} = await PostgresProvider.resolveDeviceIds([
        ...shellyIDs
    ]);
    if (!internalIds.length) throw RpcError.NotFound('device_ids');
    return {
        internalIds,
        deviceMap: new Map(
            Object.entries(idMap).map(([key, value]) => [+key, value])
        )
    };
}

// Resolve the report window: a named `period` (tz-aware, server-resolved) wins;
// otherwise the explicit from/to. The prior window is always inferred from the
// resolved range, so period-over-period deltas keep working for either input.
function reportRange(
    params: ReportGenerateEnergyParams,
    timezone: string | null
): EnergyReportRange {
    const {fromDate, toDate} = params.period
        ? resolvedPeriodRange(params, timezone)
        : {fromDate: new Date(params.from), toDate: new Date(params.to)};
    const {priorFrom, priorTo} = inferPriorWindow({
        from: fromDate,
        to: toDate
    });
    return {fromDate, toDate, priorFrom, priorTo};
}

function resolvedPeriodRange(
    params: ReportGenerateEnergyParams,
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

interface ReadEnergySeriesRequest {
    params: ReportGenerateEnergyParams;
    orgId: string;
    internalIds: number[];
    deviceMap: Map<number, string>;
    range: EnergyReportRange;
    timezone: string | null;
    tariff: TariffSpec | null;
    currency: string;
    quantityMetric: TariffQuantityMetric;
    context?: ReportJobContext;
}

async function readStoredDemandSamples(
    request: ReadEnergySeriesRequest,
    repo: ReportJobEnergyRepo,
    meterIds: readonly number[]
): Promise<{
    master: TariffDemandSample[];
    devices: TariffDemandDeviceSample[];
}> {
    const demand = request.tariff?.demand;
    if (!demand || meterIds.length === 0) return {master: [], devices: []};
    // Per-phase tag first, meter total as fallback. Reading total_apparent_power
    // alone missed every monophase meter: it reports per channel and no total.
    const [phaseTag, totalTag] =
        demand.unit === 'kVA'
            ? ['apparent_power', 'total_apparent_power']
            : ['power', 'total_power'];
    // Read a safe superset of complete local billing periods. The calculator
    // assigns every bucket using the tariff timezone and billing-day anchor;
    // a UTC month subtraction would clip western/eastern boundary buckets.
    const localFrom = dateInZone(
        request.range.fromDate,
        request.tariff!.timezone
    );
    const currentAnchorMonth =
        localFrom.day < request.tariff!.billingDay ? -1 : 0;
    const historyMonth = shiftMonth(
        localFrom.year,
        localFrom.month,
        currentAnchorMonth - Math.max(0, demand.ratchetMonths - 1)
    );
    const historyFrom = localMidnightToUtc(
        {
            year: historyMonth.year,
            month: historyMonth.month,
            day: request.tariff!.billingDay
        },
        request.tariff!.timezone
    );
    const rows = await repo.queryDevicePowerAvg({
        // The same stored buckets provide both the master bill peak and each
        // tenant's contribution at that instant. One query avoids a second
        // pass over the long-term rollup.
        internalIds: request.internalIds,
        from: historyFrom,
        to: request.range.toDate,
        bucket: '15 minutes',
        phaseTag,
        totalTag
    });
    const byBucket = new Map<string, Map<number, number>>();
    for (const row of rows) {
        const value = Number(row.avg_w);
        if (!Number.isFinite(value)) continue;
        const key = new Date(row.bucket).toISOString();
        const devices = byBucket.get(key) ?? new Map<number, number>();
        devices.set(row.device, value);
        byBucket.set(key, devices);
    }
    const required = new Set(meterIds);
    const master = [...byBucket.entries()]
        .filter(([, devices]) =>
            [...required].every((device) => devices.has(device))
        )
        .map(([bucket, devices]) => ({
            at: new Date(bucket),
            value:
                [...required].reduce(
                    (sum, device) => sum + (devices.get(device) ?? 0),
                    0
                ) / 1_000,
            unit: demand.unit,
            intervalMinutes: 15 as const
        }));
    const devices = [...byBucket.entries()].flatMap(([bucket, byDevice]) =>
        [...byDevice.entries()].map(([deviceId, value]) => ({
            at: new Date(bucket),
            deviceId,
            value: value / 1_000,
            unit: demand.unit,
            intervalMinutes: 15 as const
        }))
    );
    return {master, devices};
}

function reportBucket(params: ReportGenerateEnergyParams): string {
    const bucket = GRANULARITY_MAP[params.granularity ?? 'day'];
    if (!bucket) throw RpcError.InvalidParams('Invalid granularity');
    return bucket;
}

function rateContext(
    params: ReportGenerateEnergyParams,
    timezone: string | null
): RateContext {
    return {
        tariffMode: params.tariff_mode ?? 'single',
        tariff: params.tariff ?? 0,
        dayRate: params.day_rate ?? 0,
        nightRate: params.night_rate ?? 0,
        dayStartHour: hourFractionOf(params.day_start ?? '07:00:00'),
        dayEndHour: hourFractionOf(params.day_end ?? '23:00:00'),
        timezone
    };
}

/** Reads everything an energy report needs for one request. */
export interface EnergyReportDataBuilderContract {
    buildEnergyReportData(
        request: BuildEnergyReportDataRequest
    ): Promise<EnergyReportData>;
}

@Injectable()
export class EnergyReportDataBuilder
    implements EnergyReportDataBuilderContract
{
    private readonly logger = getLogger('energyReportData');

    public constructor(
        private readonly meterBreakdowns: EnergyReportMeterBreakdown,
        private readonly engineHelpers: EnergyEngineHelpers,
        private readonly scopes: ScopeBreakdownRepo,
        private readonly hourlyProfiles: HourlyProfileRepo,
        private readonly tariffs: TariffRepository,
        private readonly gasConversions: GasConversionRepository,
        private readonly reportCost: EnergyReportCost,
        private readonly feedIn: EnergyReportFeedIn,
        private readonly tariffPoints: EnergyReportTariffPoints,
        private readonly placesDashboards: PlacesDashboardsFacade,
        private readonly energy: EnergyReportReadFacade,
        private readonly devicesRead: DevicesReportReadFacade,
        private readonly virtualDevicesReads: VirtualDevicesReadsFacade
    ) {}

    private resolveReportQuantity(
        params: ReportGenerateEnergyParams,
        tariff: TariffSpec | null
    ): TariffQuantityMetric {
        const commodity =
            params.commodity ??
            (tariff ? this.energy.tariffCommodity(tariff) : 'electricity');
        const billedUnit =
            params.billedUnit ??
            (tariff
                ? this.energy.tariffBilledUnit(tariff)
                : this.energy.defaultBilledUnit(commodity));
        if (
            tariff &&
            (this.energy.tariffCommodity(tariff) !== commodity ||
                this.energy.tariffBilledUnit(tariff) !== billedUnit)
        ) {
            throw RpcError.InvalidParams(
                'Report commodity and billedUnit must match the selected tariff.'
            );
        }
        const metric = this.energy.quantityMetric(commodity, billedUnit);
        if (!metric) {
            throw RpcError.InvalidParams(
                `Reports cannot bill ${commodity} in ${billedUnit}.`
            );
        }
        return metric;
    }

    // Cost pass over 15-min pieces, for time-varying tariffs or a stored tariff.
    // A flat inline rate is already correct per display bucket, so it is skipped.
    private async timeVaryingCostResolver(
        request: ReadEnergySeriesRequest,
        rate: RateContext,
        repo: ReportJobEnergyRepo,
        pointRows: Awaited<
            ReturnType<ReportJobEnergyRepo['queryEnergy15minByChannel']>
        >,
        costRows: ReturnType<typeof buildEnergyCostRows>,
        rawMetric: TariffQuantityMetric
    ): Promise<CostPriceResolver | null> {
        const points = [
            ...new Map(
                pointRows.map((row) => {
                    const deviceExternalId =
                        request.deviceMap.get(row.device) ?? '';
                    const point = {
                        deviceExternalId,
                        channel: row.channel,
                        commodity: request.quantityMetric.commodity
                    };
                    return [`${deviceExternalId}|${row.channel}`, point];
                })
            ).values()
        ].filter((point) => point.deviceExternalId !== '');
        // Canonical physical hierarchy is resolved in SQL for each actual point.
        const resolverOverride = await this.tariffPoints.buildPerPointResolver({
            orgId: request.orgId,
            deviceMap: request.deviceMap,
            defaultTariff: request.tariff,
            from: request.range.fromDate,
            to: request.range.toDate,
            rate,
            points,
            rows: costRows,
            quantityMetric: request.quantityMetric,
            loadHistory: async (from, to) => {
                if (request.quantityMetric.requiresConversion) {
                    throw RpcError.Domain('ValidationFailed', {
                        message:
                            'Stepped gas tariffs require converted pre-period history and are not supported.',
                        field: 'tariff.kind'
                    });
                }
                return buildEnergyCostRows(
                    await repo.queryEnergy15minByChannel({
                        internalIds: request.internalIds,
                        from,
                        to,
                        tags: [rawMetric.consumptionTag],
                        commodity: rawMetric.commodity,
                        electricalSource: request.params.electricalSource
                    }),
                    rawMetric
                );
            }
        });
        // Flat inline rate with no tariff and no assignments is already correct.
        if (
            rate.tariffMode === 'single' &&
            !request.tariff &&
            !resolverOverride
        ) {
            return null;
        }
        return this.reportCost.buildCostPriceResolver({
            repo,
            internalIds: request.internalIds,
            from: request.range.fromDate,
            to: request.range.toDate,
            granularity: request.params.granularity ?? 'day',
            rate,
            tariff: request.tariff,
            resolverOverride,
            quantityMetric: request.quantityMetric
        });
    }

    /** Authorize the request and resolve its devices, window and tariff. */
    private async resolveEnergyReportTarget(
        request: BuildEnergyReportDataRequest
    ): Promise<EnergyReportTarget> {
        assertExactlyOneRange(request.params);
        const orgId = requireEnergyReportOrganization(
            request.sender,
            request.params
        );
        // Gate first — dashboard_settings has no org column, so a crafted id could
        // read another tenant's tariff/PV/peak config.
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
        const {shellyIDs, scope} = await resolveEnergyScope(request, orgId);
        const {internalIds, deviceMap} = await resolveDeviceMap(shellyIDs);
        const tariff = await this.resolveReportTariff(orgId, request.params);
        const quantity = this.resolveReportQuantity(request.params, tariff);
        if (!this.energy.rawQuantityMetric(quantity)) {
            throw RpcError.Domain('ValidationFailed', {
                message:
                    'The report has no supported raw quantity for conversion.',
                field: 'billedUnit'
            });
        }
        return {
            orgId,
            shellyIDs,
            scope,
            internalIds,
            deviceMap,
            timezone,
            range: reportRange(request.params, timezone),
            tariff,
            quantityMetric: quantity
        };
    }

    private liveScopedDeviceCount(shellyIDs: readonly string[]): number {
        const scopedShellyIDs = new Set(shellyIDs);
        return this.devicesRead
            .getAllDevices()
            .filter((device) => scopedShellyIDs.has(device.shellyID)).length;
    }

    private loadSyncStatus(
        internalIds: number[],
        idMap: Record<number, string>,
        repo: ReportJobEnergyRepo
    ) {
        return this.energy.loadEnergySyncStatus({
            internalIds,
            idMap,
            repo,
            lookup: (shellyID) => this.devicesRead.getDevice(shellyID)
        });
    }

    public async buildEnergyReportData(
        request: BuildEnergyReportDataRequest
    ): Promise<EnergyReportData> {
        const target = await this.resolveEnergyReportTarget(request);
        // Scope, tariff and window are resolved; nothing large has been read yet.
        await request.context?.throwIfCancelled();
        const {
            orgId,
            shellyIDs,
            scope,
            internalIds,
            deviceMap,
            timezone,
            range
        } = target;
        const tariff = target.tariff;
        const reportQuantity = target.quantityMetric;
        const mainMeterSet = new Set<string>(
            request.params.main_meter_ids ?? []
        );

        const resolvedCurrency = await reportCurrencyFor(
            orgId,
            request.params.currency
        );
        const currency = tariffDisplayCurrency(
            resolvedCurrency,
            request.params.currency,
            tariff
        );
        // Power-quality nominal V/Hz: per-report override (region/site) else the
        // deployment default. Resolved once here, threaded to both consumers.
        const nominalVoltage =
            request.params.nominalVoltage ?? tuning.report.nominalVoltage;
        const nominalHz = request.params.nominalHz ?? tuning.report.nominalHz;
        await assertNoScopedMeaningBoundary(
            orgId,
            internalIds,
            range.fromDate,
            range.toDate,
            this.energy
        );
        // Historical runs resolve the grid role at the report boundary, never at
        // today's meaning. The detailed meter breakdown splits every 15m bucket.
        await unionGridMeterDevices(
            orgId,
            mainMeterSet,
            deviceMap,
            undefined,
            range.fromDate
        );
        assertReportSafety({
            deviceCount: internalIds.length,
            from: range.fromDate,
            to: range.toDate,
            granularity: request.params.granularity ?? 'day',
            seriesCount: 4
        });
        const repo = await this.energy.reportJobEnergyRepository();
        const idMap = Object.fromEntries(deviceMap) as Record<number, string>;
        let syncStatus = await this.loadSyncStatus(internalIds, idMap, repo);
        const rollupScope = {
            internalIds,
            from: range.fromDate,
            to: range.toDate
        };
        const scopedBacklog = await repo.queryRollupBacklogInScope(
            internalIds,
            range.fromDate,
            range.toDate
        );
        const scopedRollupPending =
            this.energy.rollupBacklogTotal(scopedBacklog);
        const incompleteRanges = publicIncompleteRanges(
            // The report note and its strict check list every range, so it reads them all.
            (
                await repo.queryEmIncompleteRanges(
                    internalIds,
                    range.fromDate,
                    range.toDate,
                    null
                )
            ).ranges,
            idMap
        );
        syncStatus = {
            ...syncStatus,
            complete:
                syncStatus.devicesCatchingUp === 0 &&
                scopedRollupPending === 0 &&
                incompleteRanges.length === 0,
            rollupPendingBuckets: scopedRollupPending,
            rollupScheduledBuckets: scopedBacklog.scheduled,
            provisional: scopedBacklog.scheduled > 0
        };
        if (request.params.require_complete_data) {
            requireNoIncompleteRanges(incompleteRanges);
        }
        if (
            request.params.require_complete_data &&
            syncStatus.devicesCatchingUp > 0
        ) {
            throw RpcError.Domain('ServiceUnavailable', {
                message:
                    `${syncStatus.devicesCatchingUp} energy devices are still ` +
                    'syncing historical data'
            });
        }
        if (request.params.require_complete_data && scopedRollupPending > 0) {
            await requireCompleteRollup(
                repo,
                rollupScope,
                scopedBacklog,
                this.energy
            );
            syncStatus = await this.loadSyncStatus(internalIds, idMap, repo);
            syncStatus = {
                ...syncStatus,
                complete:
                    syncStatus.devicesCatchingUp === 0 &&
                    incompleteRanges.length === 0,
                rollupPendingBuckets: 0,
                rollupScheduledBuckets: scopedBacklog.scheduled,
                provisional: scopedBacklog.scheduled > 0
            };
        }
        // Meaning, grid-role and sync resolution are done; the long read is next.
        await request.context?.throwIfCancelled();
        const data = await this.readEnergySeries({
            params: request.params,
            orgId,
            internalIds,
            deviceMap,
            range,
            timezone,
            tariff,
            currency,
            quantityMetric: reportQuantity,
            context: request.context
        });
        let pv: Awaited<ReturnType<typeof this.resolvePvForReport>>;
        let meterBreakdown: LogicalMeterBreakdown | null;
        try {
            pv =
                data.coverage.status === 'complete' &&
                reportQuantity.commodity === 'electricity' &&
                reportQuantity.billedUnit === 'kWh'
                    ? await this.resolvePvForReport({
                          params: request.params,
                          orgId,
                          internalIds,
                          deviceMap,
                          range
                      })
                    : null;
            meterBreakdown = await this.readMeterBreakdown(
                data.coverage,
                orgId,
                internalIds,
                range
            );
        } catch (error) {
            await data.cleanup();
            throw error;
        }

        return {
            pv,
            meterBreakdown,
            syncStatus,
            orgId,
            shellyIDs,
            scope,
            internalIds,
            deviceMap,
            mainMeterSet,
            fromDate: range.fromDate,
            toDate: range.toDate,
            priorFrom: range.priorFrom,
            priorTo: range.priorTo,
            currency,
            timezone,
            tariff,
            commodity: reportQuantity.commodity,
            billedUnit: reportQuantity.billedUnit,
            nominalVoltage,
            nominalHz,
            incompleteRanges,
            ...data,
            periodDays: periodDays({
                fromDate: data.coverage.coveredFrom,
                toDate: data.coverage.coveredTo
            }),
            onlineCount: this.liveScopedDeviceCount(shellyIDs)
        };
    }

    // The detailed meter breakdown is read only for a fully covered period.
    private async readMeterBreakdown(
        coverage: QuantityCoverageInterval,
        orgId: string,
        internalIds: number[],
        range: EnergyReportRange
    ): Promise<LogicalMeterBreakdown | null> {
        return coverage.status === 'complete'
            ? await this.meterBreakdowns.buildMeterBreakdown({
                  orgId,
                  internalIds,
                  from: range.fromDate,
                  to: range.toDate
              })
            : null;
    }

    // Resolve the report's tariff: explicit tariff_id wins, else the dashboard's
    // stored tariff. Null falls back to inline rate params.
    private async resolveReportTariff(
        orgId: string,
        params: ReportGenerateEnergyParams
    ): Promise<TariffSpec | null> {
        const tariffId = await this.resolveReportTariffId(params);
        if (tariffId == null) return null;
        const repo = this.tariffs;
        const tariff = await repo.get(orgId, tariffId);
        // An explicitly-requested tariff that doesn't resolve (deleted, or another
        // org's) must fail loud — silently falling back to the inline rate would
        // bill the report at €0 for a tariff the user named.
        if (!tariff && typeof params.tariff_id === 'number') {
            throw RpcError.NotFound('tariff', String(tariffId));
        }
        return tariff;
    }

    private async resolveReportTariffId(
        params: ReportGenerateEnergyParams
    ): Promise<number | null> {
        if (typeof params.tariff_id === 'number') return params.tariff_id;
        if (typeof params.dashboardId === 'number') {
            return this.dashboardTariffId(params.dashboardId);
        }
        return null;
    }

    // Peak power is measured over the chosen devices; empty = all. One resolution
    // path, two input sources: explicit peak_device_ids param wins, else the
    // dashboard's stored selection.
    private async resolvePeakSelection(
        request: ReadEnergySeriesRequest
    ): Promise<{internalIds: number[]; constrained: boolean}> {
        const wanted = await this.resolvePeakDeviceShellyIds(request.params);
        if (!wanted || wanted.length === 0) {
            return {internalIds: request.internalIds, constrained: false};
        }
        const want = new Set(wanted);
        return {
            internalIds: request.internalIds.filter((id) =>
                want.has(request.deviceMap.get(id) ?? '')
            ),
            constrained: true
        };
    }

    private async resolvePeakDeviceShellyIds(
        params: ReportGenerateEnergyParams
    ): Promise<string[] | null> {
        return peakDeviceSource(params, this.dashboardPeakDeviceIds.bind(this));
    }

    private async dashboardPeakDeviceIds(
        dashboardId: number
    ): Promise<string[] | null> {
        try {
            const rows = await PostgresProvider.queryRows<{
                peak_device_ids: string[] | null;
            }>(
                'SELECT peak_device_ids FROM ui.fn_dashboard_settings_fetch($1)',
                [dashboardId]
            );
            const v = rows[0]?.peak_device_ids;
            return Array.isArray(v) ? v : null;
        } catch (err) {
            // Best-effort enrichment: fall back to all devices, but surface the
            // failure — never swallow it silently.
            this.logger.warn(
                'peak-device read failed for dashboard %d (using all devices): %s',
                dashboardId,
                err instanceof Error ? err.message : String(err)
            );
            return null;
        }
    }

    // Resolve + apply the PV config: true house consumption split across grid +
    // generation meters per mode. Logical-meter roles are the source of truth;
    // the legacy dashboard-JSON refs are the fallback for un-migrated dashboards.
    // null when no PV is configured.
    private async resolvePvForReport(req: {
        params: ReportGenerateEnergyParams;
        orgId: string;
        internalIds: number[];
        deviceMap: Map<number, string>;
        range: EnergyReportRange;
    }): Promise<{mode: PvMode; result: PvEnergyResult} | null> {
        const config = await this.resolvePvConfig(
            req.orgId,
            req.params.pv_mode,
            req.params.dashboardId,
            req.deviceMap,
            req.range.fromDate
        );
        if (!config) return null;
        try {
            const rows =
                await this.virtualDevicesReads.queryLogicalChannelEnergyTotals({
                    internalIds: req.internalIds,
                    from: req.range.fromDate,
                    to: req.range.toDate,
                    tags: PV_ENERGY_TAGS
                });
            const idOf = invertDeviceMap(req.deviceMap);
            const meters = resolvePvMeters({
                gridRefs: config.gridRefs,
                generationRefs: config.generationRefs,
                rows,
                idOf
            });
            return {
                mode: config.mode,
                result: computePvEnergy({mode: config.mode, ...meters})
            };
        } catch (err) {
            // Best-effort like the config read above: drop only the PV section
            // on a DB error, never fail the whole report.
            this.logger.warn(
                'PV channel-energy read failed for org %s (PV section skipped): %s',
                req.orgId,
                err instanceof Error ? err.message : String(err)
            );
            return null;
        }
    }

    // Roles first (SSOT), then legacy dashboard refs. Mode is the display switch:
    // explicit pv_mode param wins, else the dashboard's. No PV (null) disables the
    // summary even with grid+pv meters.
    private async resolvePvConfig(
        orgId: string,
        pvModeOverride: PvMode | undefined,
        dashboardId: number | undefined,
        deviceMap: Map<number, string>,
        asOf: Date
    ): Promise<PvConfig | null> {
        const roleRefs = await this.pvRefsFromRoles(orgId, deviceMap, asOf);
        if (roleRefs) {
            const mode =
                pvModeOverride ?? (await this.dashboardPvMode(dashboardId));
            if (mode === null) return null; // PV disabled
            return {mode, ...roleRefs};
        }
        if (typeof dashboardId !== 'number') return null;
        const legacy = await this.dashboardPvConfig(dashboardId);
        // Legacy refs keep the dashboard's mode unless the report overrides it.
        return legacy && pvModeOverride
            ? {...legacy, mode: pvModeOverride}
            : legacy;
    }

    private async pvRefsFromRoles(
        orgId: string,
        deviceMap: Map<number, string>,
        asOf: Date
    ): Promise<PvRoleRefs | null> {
        try {
            const refs = pvRefsFromMeters(
                await this.energy.listLogicalMeters(
                    orgId,
                    undefined,
                    undefined,
                    asOf
                ),
                deviceMap
            );
            const usable =
                refs.gridRefs.length > 0 && refs.generationRefs.length > 0;
            return usable ? refs : null;
        } catch (err) {
            this.logger.warn(
                'PV role read failed for org %s (falling back to dashboard config): %s',
                orgId,
                err instanceof Error ? err.message : String(err)
            );
            return null;
        }
    }

    // Dashboard PV mode — the display switch. null = No PV (disabled). No dashboard
    // → parallel default; read error → null (drop the section).
    private async dashboardPvMode(
        dashboardId: number | undefined
    ): Promise<PvMode | null> {
        if (typeof dashboardId !== 'number') return 'parallel';
        try {
            const rows = await PostgresProvider.queryRows<{pv_mode: unknown}>(
                'SELECT pv_mode FROM ui.dashboard_settings WHERE dashboard_id = $1',
                [dashboardId]
            );
            return parsePvMode(rows[0]?.pv_mode);
        } catch (err) {
            this.logger.warn(
                'PV mode read failed for dashboard %d (PV section skipped): %s',
                dashboardId,
                err instanceof Error ? err.message : String(err)
            );
            return null;
        }
    }

    private async dashboardPvConfig(
        dashboardId: number
    ): Promise<PvConfig | null> {
        try {
            const rows = await PostgresProvider.queryRows<{
                pv_mode: unknown;
                pv_grid_refs: unknown;
                pv_generation_refs: unknown;
            }>(
                'SELECT pv_mode, pv_grid_refs, pv_generation_refs FROM ui.fn_dashboard_settings_fetch($1)',
                [dashboardId]
            );
            return parsePvConfigRow(rows[0]);
        } catch (err) {
            this.logger.warn(
                'PV config read failed for dashboard %d (PV section skipped): %s',
                dashboardId,
                err instanceof Error ? err.message : String(err)
            );
            return null;
        }
    }

    private async dashboardTariffId(
        dashboardId: number
    ): Promise<number | null> {
        try {
            const rows = await PostgresProvider.queryRows<{
                tariff_id: number | null;
            }>(
                'SELECT tariff_id FROM ui.dashboard_settings WHERE dashboard_id = $1',
                [dashboardId]
            );
            return rows[0]?.tariff_id ?? null;
        } catch (err) {
            // Best-effort: fall back to inline rates, but log the failure.
            this.logger.warn(
                'tariff_id read failed for dashboard %d (using inline rates): %s',
                dashboardId,
                err instanceof Error ? err.message : String(err)
            );
            return null;
        }
    }

    private async readEnergySeries(request: ReadEnergySeriesRequest): Promise<{
        priorConsByDevice: Map<number, number>;
        priorTotalCons: number;
        timeSeries: BoundedTimeSeriesAggregation;
        phase: BoundedPhaseAggregation;
        frequency: FrequencyStats;
        measured: MeasuredMetrics;
        demandSamples: readonly TariffDemandSample[];
        demandDeviceSamples: readonly TariffDemandDeviceSample[];
        hourlyConsumedKWh: readonly number[];
        locationScope: ScopeData;
        groupScope: ScopeData;
        tagScope: ScopeData;
        feedInPricing: EnergyReportFeedInPricing | null;
        gasConversions: readonly GasConversionDisclosure[];
        coverage: QuantityCoverageInterval;
        cleanup(): Promise<void>;
    }> {
        const bucket = reportBucket(request.params);
        const rate = rateContext(request.params, request.timezone);
        const cancelCheck = createReportCancelPoller(request.context);
        const repo = await this.energy.reportJobEnergyRepository();
        const electrical =
            request.quantityMetric.commodity === 'electricity' &&
            request.quantityMetric.billedUnit === 'kWh';
        const peakSelection = electrical
            ? await this.resolvePeakSelection(request)
            : {internalIds: [] as number[], constrained: false};
        const demandSeries = electrical
            ? await readStoredDemandSamples(
                  request,
                  repo,
                  peakSelection.internalIds
              )
            : {master: [], devices: []};
        const rawMetric = this.energy.rawQuantityMetric(request.quantityMetric);
        if (!rawMetric) {
            throw RpcError.Domain('ValidationFailed', {
                message:
                    'The report has no supported raw quantity for conversion.',
                field: 'billedUnit'
            });
        }
        const measuredRows = await repo.queryEnergy15minByChannel({
            internalIds: request.internalIds,
            from: request.range.fromDate,
            to: request.range.toDate,
            tags: [
                rawMetric.consumptionTag,
                ...(rawMetric.returnedTag ? [rawMetric.returnedTag] : [])
            ],
            commodity: rawMetric.commodity,
            electricalSource: request.params.electricalSource
        });
        // A live meter whose counter never moved reports a real zero, so the report
        // states it as measured rather than refusing the period as unrecorded.
        const pointRows = await this.energy.meteredRowsOrZero(
            measuredRows,
            () =>
                this.energy.readMeteredZeroRows({
                    repo,
                    internalIds: request.internalIds,
                    from: request.range.fromDate,
                    to: request.range.toDate,
                    metric: rawMetric
                })
        );
        // The job's own read decides "nothing recorded"; a second read only to ask would double the cost.
        if (pointRows.length === 0) {
            throw RpcError.Domain('NoRecordedData', {
                operation: 'report.generate',
                details: {
                    requestedFrom: request.range.fromDate.toISOString(),
                    requestedTo: request.range.toDate.toISOString(),
                    coveredFrom: null,
                    coveredTo: null,
                    commodity: rawMetric.commodity,
                    billedUnit: rawMetric.billedUnit,
                    devicesInScope: request.internalIds.length
                }
            });
        }
        const coverage = await resolveQuantityCoverageInterval(
            pointRows,
            request.range.fromDate,
            request.range.toDate,
            rawMetric,
            {
                internalIds: request.internalIds,
                readJoinDates: (ids) => repo.resolveDeviceJoinDates(ids)
            },
            // A report over a partly recorded range has something true to show, and
            // says so in its own coverage section rather than refusing outright.
            {clampToRecorded: true}
        );
        const measuredRange = measuredEnergyRange(request.range, coverage);
        const measuredRequest = {...request, range: measuredRange};
        const gasConversion = request.quantityMetric.requiresConversion
            ? await this.energy.prepareGasReportConversion({
                  orgId: request.orgId,
                  deviceMap: request.deviceMap,
                  currentRawRows: pointRows,
                  priorRawRows:
                      coverage.status === 'partial'
                          ? []
                          : await repo.queryEnergy15minByChannel({
                                internalIds: request.internalIds,
                                from: request.range.priorFrom,
                                to: request.range.priorTo,
                                tags: [rawMetric.consumptionTag],
                                commodity: 'gas',
                                electricalSource:
                                    request.params.electricalSource
                            }),
                  rawMetric,
                  targetMetric: request.quantityMetric,
                  granularity: request.params.granularity ?? 'day',
                  repo: this.gasConversions
              })
            : null;
        const costRows = gasConversion
            ? gasConversion.currentRows
            : buildEnergyCostRows(pointRows, rawMetric);
        const costResolver = await this.timeVaryingCostResolver(
            measuredRequest,
            rate,
            repo,
            pointRows,
            costRows,
            rawMetric
        );
        const feedInPricing =
            electrical || request.quantityMetric.commodity === 'gas'
                ? await this.feedIn.readEnergyReportFeedInPricing({
                      orgId: request.orgId,
                      repo,
                      internalIds: request.internalIds,
                      deviceMap: request.deviceMap,
                      from: measuredRange.fromDate,
                      to: measuredRange.toDate,
                      quantityMetric: request.quantityMetric,
                      electricalSource: request.params.electricalSource,
                      importCurrency: request.currency,
                      sourceRows: pointRows,
                      preparedRows: gasConversion?.currentRows
                  })
                : null;
        const [
            bounded,
            priorConsByDevice,
            hourlyProfile,
            locationScope,
            groupScope,
            tagScope
        ] = await Promise.all([
            buildBoundedEnergySeries({
                internalIds: request.internalIds,
                from: measuredRange.fromDate,
                to: measuredRange.toDate,
                bucket,
                granularity: request.params.granularity ?? 'day',
                timezone: request.timezone,
                deviceMap: request.deviceMap,
                rate,
                costResolver,
                peakInternalIds: peakSelection.internalIds,
                quantityMetric: request.quantityMetric,
                quantityConversion: gasConversion ?? undefined,
                electricalSource: request.params.electricalSource,
                // Cancel is honoured inside the read, not only around it.
                onChunk: request.context
                    ? () => cancelCheck.throwIfCancelled()
                    : undefined
            }),
            coverage.status === 'partial'
                ? Promise.resolve(new Map<number, number>())
                : gasConversion
                  ? Promise.resolve(gasConversion.priorByDevice)
                  : this.engineHelpers.fetchPriorConsumptionByDevice({
                        internalIds: request.internalIds,
                        priorFrom: request.range.priorFrom,
                        priorTo: request.range.priorTo,
                        quantityMetric: request.quantityMetric,
                        electricalSource: request.params.electricalSource
                    }),
            electrical
                ? this.hourlyProfiles.fetchHourlyProfile(
                      {
                          deviceIds: request.internalIds,
                          from: measuredRange.fromDate,
                          to: measuredRange.toDate,
                          timezone: request.timezone ?? undefined
                      },
                      await this.energy.reportJobDbCaller()
                  )
                : Promise.resolve({consumedKWh: []}),
            this.scopes.fetchLocationScope(request.orgId, [
                ...request.deviceMap.values()
            ]),
            this.scopes.fetchGroupScope(request.orgId, [
                ...request.deviceMap.values()
            ]),
            this.scopes.fetchTagScope(request.orgId, [
                ...request.deviceMap.values()
            ])
        ]);
        const timeSeries = bounded.timeSeries;
        // Billed demand: the highest 15-minute average, at 15-minute grain rather
        // than smoothed over the display bucket. Never the display-bucket mean.
        if (typeof timeSeries.truePeakPower === 'number') {
            timeSeries.peakPower = +timeSeries.truePeakPower.toFixed(1);
        } else if (peakSelection.constrained) timeSeries.peakPower = 0;
        return {
            priorConsByDevice,
            priorTotalCons: totalPriorConsumption(priorConsByDevice),
            timeSeries,
            phase: bounded.phase,
            frequency: timeSeries.frequency,
            measured: timeSeries.measured,
            demandSamples: demandSeries.master,
            demandDeviceSamples: demandSeries.devices,
            hourlyConsumedKWh: hourlyProfile.consumedKWh,
            locationScope,
            groupScope,
            tagScope,
            feedInPricing,
            gasConversions: gasConversion?.disclosures ?? [],
            coverage,
            cleanup: bounded.cleanup
        };
    }
}
