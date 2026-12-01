import {roundCurrencyAmount} from '@contracts/_currency';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import RpcError from '@platform/rpc/types/RpcError';
import {DomainError} from '@platform/shared/errors/domainError';
import {dateInZone} from '@platform/shared/services/localTimeInZone';
import {
    localMidnightToUtc,
    shiftMonth
} from '@platform/shared/services/reportPeriod';

import {
    defaultEnergyRepository,
    type EnergyRepository
} from '../../../adapters/repositories/energyRepository';
import {listLogicalMeters} from '../../../adapters/repositories/logicalMeterRepository';
import {TariffRepository} from '../../../adapters/repositories/tariffRepository';
import {type SenderCapabilities} from '../../../public/types/energy.query.types';
import {
    addWarning,
    assertQuoteWorkload,
    bandBasisOf,
    devicesForSelector,
    isBilled,
    loadAppliedTariffs,
    minuteTotals,
    partialCoverageWarning,
    publicBand,
    quoteEnergyParams,
    rawQuoteMetric,
    requiresSingleServicePoint,
    requiresSingleTariff,
    snapshotHash,
    validateAndResolveChannels
} from '../../utils/energyBillingQuote.util';
import {
    directionTotals,
    publicDemand,
    validateQuoteRequest
} from '../../utils/energyBillingQuoteBilling.util';
import {
    assertQuoteSeriesWorkload,
    publicAvoidedImportCost
} from '../../utils/energyBillingQuoteSeries.util';
import {readMeteredZeroRows} from '../../utils/energyMeteredZero.util';
import {
    meterOwnsEveryMeasuredChannel,
    resolveMeterBillingScope
} from '../../utils/energyMeterScope.util';
import {calculateTariffTaxes} from '../../utils/report/tariffTaxes.utils';
import {resolveScope} from '../energy/queryHandler';
import {QueryPricing} from '../energy/queryPricing';
import {reportBillCounterHolds} from '../ports/billCounterHoldAlerts.slot';
import {
    boundIncompleteRanges,
    publicIncompleteRanges,
    readOpenRangePage,
    readOpenRangesToFilter
} from '../ports/reportCompleteness.slot';
import {
    calculateBillChargeSummary,
    pvRefsFromMeters
} from '../ports/reportPricing.slot';
import {CounterTotal} from './counterTotal';

import type {
    BillQuoteParams,
    BillQuoteResponse,
    BillQuoteUsageBucket,
    BillQuoteWarning
} from '@contracts/bill';
import type {EnergyLogicalMeter} from '@contracts/energy';
import type {TariffSpec} from '@contracts/tariff';
import type {BillCounterHold} from '../../../public/types/energy.billCounterHold.types';
import type {BoundedIncompleteRanges} from '../../../public/types/energy.reportCompleteness.types';
import type {QuantityCoverageInterval} from '../../../public/types/energy.reportPricing.types';
import type {TariffDemandSample} from '../../../public/types/energy.tariffCharges.types';
import type {
    CounterTotalsInput,
    QuoteTariffReader
} from '../../types/energyBillingQuote.types';
import type {
    CounterBillTotals,
    CounterDirectionTotals
} from '../../types/energyCounterTotal.types';
import type {EmCounterEnergy} from '../../types/energyEmCounterEnergy.types';
import type {MeterBillingScope} from '../../types/energyMeterScope.types';
import type {
    EnergyPricingChannelWindow,
    EnergyPricingPoint,
    EnergyQueryPricingAvoidedImportCost,
    EnergyQueryPricingBandUsage,
    EnergyQueryPricingBucketUsage,
    EnergyQueryPricingDeps,
    EnergyQueryPricingDeviceUsage
} from '../../types/energyQueryPricing.types';

interface BillingQuoteDeps {
    energyRepo?: EnergyRepository;
    tariffRepo?: QuoteTariffReader;
    pricingDeps?: EnergyQueryPricingDeps;
    calculatePricing?: QueryPricing['calculateEnergyQueryPricing'];
    /** Logical-meter roles say which points meter on-site generation; only the PV case reads them */
    listLogicalMeters?: (
        orgId: string,
        asOf: Date
    ) => Promise<EnergyLogicalMeter[]>;
    /** Counter-to-minutes tolerance in percent; defaults to FM_EM_COUNTER_CHECK_TOLERANCE_PCT. */
    counterTolerancePct?: number;
    /** Alert hook for channels whose counter check holds the bill total. */
    onCounterHold?: (hold: BillCounterHold) => void;
}

/** What BillingQuote offers its takers. */
interface BillingQuoteContract
    extends Pick<BillingQuote, 'calculateBillingQuote'> {}

@Injectable()
export class BillingQuote implements BillingQuoteContract {
    public constructor(
        private readonly queryPricing: QueryPricing,
        private readonly tariffRepository: TariffRepository,
        private readonly counterTotal: CounterTotal
    ) {}

    /** Stricter than chart cost: refuses unless scope is one billing point with all determinants */
    public async calculateBillingQuote(
        params: BillQuoteParams,
        sender: SenderCapabilities,
        deps: BillingQuoteDeps = {}
    ): Promise<BillQuoteResponse> {
        const {from, to} = validateQuoteRequest(params);
        const orgId = sender.getOrganizationId();
        if (!orgId) throw RpcError.Unauthorized();
        const repo = deps.energyRepo ?? (await defaultEnergyRepository());
        const meterScope = params.meterIds
            ? await readMeterScope(deps, {orgId, params, from, repo, sender})
            : null;
        const selectedDevices = devicesForSelector(params);
        const scope =
            meterScope ??
            (await resolveScope(
                sender,
                {
                    ...(params.scope ? {scope: params.scope} : {}),
                    ...(selectedDevices ? {devices: selectedDevices} : {})
                },
                repo
            ));
        const channelKeys =
            meterScope?.channelKeys ??
            validateAndResolveChannels(params, scope.idMap);
        assertQuoteWorkload(
            from,
            to,
            scope.internalIds.length,
            channelKeys?.size
        );
        assertQuoteSeriesWorkload(from, to, params.seriesBucket);
        const generationPoints = params.avoidedImportCost
            ? await resolveGenerationPoints(deps, orgId, scope.idMap, from)
            : [];
        const rawMetric = rawQuoteMetric(params);
        const energyParams = quoteEnergyParams(params, from, to, rawMetric);
        const calculatePricing =
            deps.calculatePricing ??
            this.queryPricing.calculateEnergyQueryPricing.bind(
                this.queryPricing
            );
        let deviceBreakdown: readonly EnergyQueryPricingDeviceUsage[] = [];
        let usageSeries: readonly EnergyQueryPricingBucketUsage[] = [];
        let bandUsage: readonly EnergyQueryPricingBandUsage[] = [];
        let avoidedImportCost: EnergyQueryPricingAvoidedImportCost | null =
            null;
        let quantityCoverage: QuantityCoverageInterval = {
            status: 'complete',
            requestedFrom: from,
            requestedTo: to,
            coveredFrom: from,
            coveredTo: to,
            fraction: 1
        };
        const callerCapture = deps.pricingDeps?.captureDeviceUsage;
        const callerBucketCapture = deps.pricingDeps?.captureBucketUsage;
        const callerBandCapture = deps.pricingDeps?.captureBandUsage;
        const callerWindowCapture = deps.pricingDeps?.captureChannelWindows;
        let channelWindows: readonly EnergyPricingChannelWindow[] = [];
        const callerAvoidedCapture = deps.pricingDeps?.captureAvoidedImportCost;
        const callerCoverageCapture = deps.pricingDeps?.captureQuantityCoverage;
        let meteredZero = false;
        const pricing = await calculatePricing(
            energyParams,
            sender,
            repo,
            scope,
            {
                ...deps.pricingDeps,
                allowLongRange: true,
                allowPartialQuantityCoverage: true,
                clampPartialQuantityCoverage: true,
                readMeteredZeroRows: async (metric) => {
                    const rows = await readMeteredZeroRows({
                        repo,
                        internalIds: scope.internalIds,
                        from,
                        to,
                        metric
                    });
                    meteredZero = rows.length > 0;
                    return rows;
                },
                captureQuantityCoverage: (coverage) => {
                    quantityCoverage = coverage;
                    callerCoverageCapture?.(coverage);
                },
                captureDeviceUsage: (items) => {
                    deviceBreakdown = items;
                    callerCapture?.(items);
                },
                captureBandUsage: (items) => {
                    bandUsage = items;
                    callerBandCapture?.(items);
                },
                captureChannelWindows: (items) => {
                    channelWindows = items;
                    callerWindowCapture?.(items);
                },
                ...(params.seriesBucket
                    ? {
                          seriesBucket: params.seriesBucket,
                          captureBucketUsage: (items) => {
                              usageSeries = items;
                              callerBucketCapture?.(items);
                          }
                      }
                    : {}),
                ...(params.avoidedImportCost
                    ? {
                          generationPoints,
                          captureAvoidedImportCost: (result) => {
                              avoidedImportCost = result;
                              callerAvoidedCapture?.(result);
                          }
                      }
                    : {}),
                ...(channelKeys
                    ? {
                          includePoint: (device: string, channel: number) =>
                              channelKeys.has(`${device}|${channel}`)
                      }
                    : {})
            }
        );
        if (params.billedUnit && pricing.billedUnit !== params.billedUnit) {
            throw new DomainError('ValidationFailed', {
                message: `Resolved tariffs bill in ${pricing.billedUnit}, not requested unit ${params.billedUnit}.`,
                field: 'billedUnit'
            });
        }

        const warnings: BillQuoteWarning[] = [];
        const missing = new Set<string>();
        if (quantityCoverage.status === 'partial') {
            warnings.push(partialCoverageWarning(quantityCoverage));
        }
        const gaps = await billedIncompleteRanges(repo, {
            scope,
            from,
            to,
            channelKeys
        });
        // The count, not the capped list, decides: one open range anywhere makes the bill partial.
        if (gaps.incompleteRangeCount > 0) {
            addWarning(
                warnings,
                missing,
                'em_history_incomplete',
                `Meter history is incomplete in ${gaps.incompleteRangeCount} range(s) of this period, listed in incompleteRanges. The quote does not treat them as zero consumption.`
            );
        }
        // Measured, so it never blocks a bill; reported so a zero line reads as proof
        if (meteredZero) {
            warnings.push({
                code: 'measured_zero_consumption',
                message:
                    'The meter reported throughout this period and its energy counter did not advance, so the billed quantity is a measured zero rather than missing data.'
            });
        }
        if (pricing.status === 'unconfigured') {
            addWarning(
                warnings,
                missing,
                'tariff_not_configured',
                'No tariff assignment covers the measured quantity.'
            );
        } else if (pricing.status === 'partial') {
            addWarning(
                warnings,
                missing,
                'partially_priced',
                'Some measured quantity is not covered by a tariff assignment.'
            );
        }
        const counter = await readCounterTotals(deps, {
            counterTotal: this.counterTotal,
            repo,
            orgId,
            scope,
            channelKeys,
            from,
            to,
            metric: rawMetric,
            pricing,
            channelWindows
        });
        for (const hold of counter?.holds ?? []) {
            addWarning(warnings, missing, hold.code, hold.message);
        }
        const usage = counter ?? minuteTotals(pricing);
        const tariffRepo = deps.tariffRepo ?? this.tariffRepository;
        const importTariffs = await loadAppliedTariffs(
            tariffRepo,
            orgId,
            pricing.tariffIds
        );
        const exportTariffs = await loadAppliedTariffs(
            tariffRepo,
            orgId,
            pricing.exportTariffIds
        );
        const tariff =
            importTariffs.length === 1 ? importTariffs[0].spec : null;
        const multipleTariffsNeedContractScope =
            importTariffs.length > 1 &&
            importTariffs.some((item) => requiresSingleTariff(item.spec));
        if (multipleTariffsNeedContractScope) {
            addWarning(
                warnings,
                missing,
                'multiple_import_tariffs',
                "The scope resolves to multiple import tariffs with fixed, demand, component, or tax rules. Usage is priced, but Fleet will not apply one tariff's contract charges to the whole scope."
            );
        }
        // One logical meter is one utility connection, so contract charges apply to meters together
        const oneConnection =
            meterScope !== null && params.meterIds?.length === 1;
        const coherentServicePoint =
            oneConnection ||
            scope.internalIds.length === 1 ||
            channelKeys?.size === 1;
        if (
            tariff &&
            requiresSingleServicePoint(tariff) &&
            !coherentServicePoint
        ) {
            addWarning(
                warnings,
                missing,
                'billing_service_point_ambiguous',
                'This scope contains multiple meters but the tariff has fixed, demand, or component rules. Request one billing service point or use separate quotes.'
            );
        }

        const canCalculateBill =
            quantityCoverage.status === 'complete' &&
            pricing.status === 'priced' &&
            tariff !== null &&
            pricing.tariffIds.length === 1 &&
            usage.quantity !== null &&
            (!requiresSingleServicePoint(tariff) || coherentServicePoint);
        const periodDays = Math.max(
            0,
            (to.getTime() - from.getTime()) / (24 * 60 * 60 * 1000)
        );
        const usageCharge = usage.usageCharge;
        const usageOnlyComplete =
            quantityCoverage.status === 'complete' &&
            pricing.status === 'priced' &&
            importTariffs.length > 1 &&
            !multipleTariffsNeedContractScope &&
            usageCharge !== null;
        let summary: ReturnType<typeof calculateBillChargeSummary> = null;
        if (canCalculateBill && usageCharge !== null) {
            const demandSamples = tariff.demand
                ? await readDemandSamples({
                      repo,
                      internalIds: scope.internalIds,
                      from,
                      to,
                      tariff
                  })
                : [];
            const peakPowerW =
                tariff.demandRate && !tariff.demand
                    ? await repo.queryPeakPowerW({
                          internalIds: scope.internalIds,
                          from,
                          to
                      })
                    : 0;
            const demandNeeded = Boolean(tariff.demand || tariff.demandRate);
            const wholeDeviceDemand =
                !demandNeeded ||
                (meterScope
                    ? await meterCoversWholeDevices({
                          repo,
                          meterScope,
                          tags: energyParams.tags ?? [],
                          from,
                          to
                      })
                    : channelKeys === null);
            if (!wholeDeviceDemand) {
                addWarning(
                    warnings,
                    missing,
                    'channel_demand_unavailable',
                    'Demand charges require a scoped billing-demand determinant; Fleet will not substitute a whole-device peak for selected channels.'
                );
            } else {
                summary = calculateBillChargeSummary({
                    tariff,
                    peakPowerW: peakPowerW ?? 0,
                    periodDays,
                    fromDate: from,
                    toDate: to,
                    energyCost: usageCharge,
                    consumptionUnits: usage.quantity ?? 0,
                    currencySymbol: '',
                    demandSamples
                });
                if (summary?.demandResult?.complete === false) {
                    addWarning(
                        warnings,
                        missing,
                        'demand_history_incomplete',
                        summary.demandResult.reason ??
                            'Demand history does not cover every required billing interval.'
                    );
                }
            }
        }

        const returnedNeedsTariff = (usage.returnedQuantity ?? 0) > 1e-12;
        if (returnedNeedsTariff && usage.exportCredit === null) {
            addWarning(
                warnings,
                missing,
                'export_tariff_not_configured',
                'Returned energy is present but is not fully covered by an export tariff.'
            );
        }
        const taxResult =
            summary && tariff
                ? calculateTariffTaxes(
                      summary.taxes,
                      {
                          energy: usageCharge ?? 0,
                          demand: summary.demand,
                          standing: summary.standing
                      },
                      summary.fractionDigits
                  )
                : null;
        const coveredNetCost =
            pricing.status !== 'unconfigured' &&
            pricing.currency !== null &&
            usage.coveredUsageCharge !== null &&
            usage.returnedQuantity !== null &&
            (!returnedNeedsTariff || usage.exportCredit !== null)
                ? roundCurrencyAmount(
                      usage.coveredUsageCharge - (usage.exportCredit ?? 0),
                      pricing.currency
                  )
                : null;
        const billTotal =
            summary?.total ?? (usageOnlyComplete ? usageCharge : null);
        const complete =
            (summary?.complete === true || usageOnlyComplete) &&
            billTotal !== null &&
            (!returnedNeedsTariff || usage.exportCredit !== null) &&
            missing.size === 0;
        const netCost =
            complete && billTotal !== null
                ? roundCurrencyAmount(
                      billTotal - (usage.exportCredit ?? 0),
                      pricing.currency
                  )
                : null;

        return {
            status:
                pricing.status === 'unconfigured'
                    ? 'unconfigured'
                    : complete
                      ? 'priced'
                      : 'partial',
            complete,
            from: from.toISOString(),
            to: to.toISOString(),
            currency: pricing.currency,
            billedUnit: pricing.billedUnit,
            quantity: usage.quantity,
            pricedQuantity: usage.pricedQuantity,
            unpricedQuantity: usage.unpricedQuantity,
            returnedQuantity: usage.returnedQuantity,
            usageCharge,
            coveredUsageCharge: usage.coveredUsageCharge,
            coveredNetCost,
            coveredNetCostBasis: 'priced_measured_usage_only',
            dataCoverage: {
                basis: 'recorded_quantity_interval',
                status: quantityCoverage.status,
                requestedFrom: quantityCoverage.requestedFrom.toISOString(),
                requestedTo: quantityCoverage.requestedTo.toISOString(),
                coveredFrom: quantityCoverage.coveredFrom.toISOString(),
                coveredTo: quantityCoverage.coveredTo.toISOString(),
                fraction: quantityCoverage.fraction
            },
            ...gaps,
            standingCharge: summary?.standing ?? (usageOnlyComplete ? 0 : null),
            demandCharge: summary?.demand ?? (usageOnlyComplete ? 0 : null),
            demand: publicDemand(summary?.demandResult ?? null),
            bands: bandUsage.length > 0 ? bandUsage.map(publicBand) : null,
            bandBasis: bandUsage.length > 0 ? bandBasisOf(tariff) : null,
            components:
                summary?.components.lines.map((line) => ({
                    code: line.code,
                    name: line.name,
                    chargeClass: line.chargeClass,
                    amount: line.amount,
                    taxable: line.taxable
                })) ?? [],
            taxes: taxResult?.items ?? [],
            exportCredit: usage.exportCredit,
            netCost,
            tariffIds: pricing.tariffIds,
            exportTariffIds: pricing.exportTariffIds,
            appliedTariffs: importTariffs.map((item) => item.public),
            appliedExportTariffs: exportTariffs.map((item) => item.public),
            tariffSnapshotHash: tariff ? snapshotHash(tariff) : null,
            assignmentSources: pricing.assignmentSources,
            exportAssignmentSources: pricing.exportAssignmentSources,
            deviceBreakdownBasis: 'measured_usage_only',
            deviceBreakdown: [...deviceBreakdown],
            // Both blocks are opt-in: without the new params the response is unchanged byte for byte
            ...(params.seriesBucket
                ? {
                      seriesBucket: params.seriesBucket,
                      seriesBasis: 'measured_usage_only' as const,
                      series: usageSeries.map(
                          (bucket): BillQuoteUsageBucket => ({...bucket})
                      )
                  }
                : {}),
            ...(params.avoidedImportCost
                ? {
                      avoidedImportCost:
                          publicAvoidedImportCost(avoidedImportCost)
                  }
                : {}),
            ...(pricing.gasConversions
                ? {gasConversions: pricing.gasConversions}
                : {}),
            ...(counter ? {counterEnergy: counter.counterEnergy} : {}),
            warnings,
            missingConfigurationReasons: [...missing]
        };
    }
}

/** Points of logical meters with a generation role, within the caller's authorized scope */
async function resolveGenerationPoints(
    deps: BillingQuoteDeps,
    orgId: string,
    idMap: Readonly<Record<number, string>>,
    asOf: Date
): Promise<EnergyPricingPoint[]> {
    const read = deps.listLogicalMeters ?? defaultLogicalMeterReader;
    const deviceMap = new Map<number, string>(
        Object.entries(idMap).map(([id, external]) => [Number(id), external])
    );
    const refs = pvRefsFromMeters(await read(orgId, asOf), deviceMap);
    return refs.generationRefs
        .filter(
            (ref): ref is {device: string; channel: number} =>
                ref.channel !== null
        )
        .map((ref) => ({device: ref.device, channel: ref.channel}));
}

/** The billing scope of the logical meters the caller named. */
async function readMeterScope(
    deps: BillingQuoteDeps,
    input: {
        orgId: string;
        params: BillQuoteParams;
        from: Date;
        repo: EnergyRepository;
        sender: SenderCapabilities;
    }
): Promise<MeterBillingScope> {
    const read = deps.listLogicalMeters ?? defaultLogicalMeterReader;
    return resolveMeterBillingScope({
        meterIds: input.params.meterIds ?? [],
        meters: await read(input.orgId, input.from),
        commodity: input.params.commodity,
        repo: input.repo,
        sender: input.sender
    });
}

/** Whether whole-device power is a safe demand determinant; see meterOwnsEveryMeasuredChannel */
async function meterCoversWholeDevices(input: {
    repo: EnergyRepository;
    meterScope: MeterBillingScope;
    tags: readonly string[];
    from: Date;
    to: Date;
}): Promise<boolean> {
    const measured = await input.repo.queryChannelEnergyTotals({
        internalIds: input.meterScope.internalIds,
        from: input.from,
        to: input.to,
        tags: input.tags
    });
    return meterOwnsEveryMeasuredChannel({
        channelKeys: input.meterScope.channelKeys,
        idMap: input.meterScope.idMap,
        measured
    });
}

/** The meter counter as the energy totals of the billed EM channels; null when none has counter readings. */
async function readCounterTotals(
    deps: BillingQuoteDeps,
    input: CounterTotalsInput
): Promise<CounterBillTotals | null> {
    if (input.metric.commodity !== 'electricity') return null;
    const tags = [input.metric.consumptionTag, input.metric.returnedTag].filter(
        (tag): tag is string => tag !== null
    );
    const query = {
        internalIds: input.scope.internalIds,
        from: input.from,
        to: input.to,
        tags
    };
    const counters: EmCounterEnergy[] = (
        await input.repo.queryEmCounterEnergy(query)
    ).filter((c) => isBilled(input, c));
    if (counters.length === 0) return null;
    const minutes = await input.repo.queryChannelEnergyTotals(query);
    const tolerancePct =
        deps.counterTolerancePct ?? tuning.energy.emCounterCheckTolerancePct;
    const direction = (tag: string | null, kind: 'import' | 'export') =>
        tag === null
            ? null
            : directionTotals(input, {
                  counters: counters.filter((c) => c.tag === tag),
                  minutes: minutes.filter(
                      (m) => m.tag === tag && isBilled(input, m)
                  ),
                  tolerancePct,
                  windows: input.channelWindows.filter(
                      (w) => w.direction === kind
                  )
              });
    const imp = direction(input.metric.consumptionTag, 'import');
    const exp = direction(input.metric.returnedTag, 'export');
    raiseHolds(deps, input, {import: imp, export: exp});
    return input.counterTotal.counterBillTotals({
        pricing: input.pricing,
        import: imp,
        export: exp
    });
}

function raiseHolds(
    deps: BillingQuoteDeps,
    input: CounterTotalsInput,
    totals: {
        import: CounterDirectionTotals | null;
        export: CounterDirectionTotals | null;
    }
): void {
    const channels = (['import', 'export'] as const).flatMap((direction) =>
        (totals[direction]?.section.channels ?? []).flatMap((c) =>
            c.status === 'minutes_above_counter' ||
            c.status === 'counter_above_minutes'
                ? [
                      {
                          device: c.device,
                          channel: c.channel,
                          direction,
                          status: c.status,
                          counterWh:
                              c.counterQuantity === null
                                  ? null
                                  : c.counterQuantity *
                                    input.metric.storedUnitsPerBilledUnit,
                          minuteWh:
                              c.minuteQuantity *
                              input.metric.storedUnitsPerBilledUnit
                      }
                  ]
                : []
        )
    );
    if (channels.length === 0) return;
    (deps.onCounterHold ?? reportBillCounterHolds)({
        organizationId: input.orgId,
        from: input.from,
        to: input.to,
        channels
    });
}

function defaultLogicalMeterReader(
    orgId: string,
    asOf: Date
): Promise<EnergyLogicalMeter[]> {
    return listLogicalMeters(orgId, undefined, undefined, asOf);
}

interface ReadDemandSamplesParams {
    repo: EnergyRepository;
    internalIds: readonly number[];
    from: Date;
    to: Date;
    tariff: TariffSpec;
}

async function readDemandSamples({
    repo,
    internalIds,
    from,
    to,
    tariff
}: ReadDemandSamplesParams): Promise<TariffDemandSample[]> {
    if (!tariff.demand || internalIds.length === 0) return [];
    const [phaseTag, totalTag] =
        tariff.demand.unit === 'kVA'
            ? ['apparent_power', 'total_apparent_power']
            : ['power', 'total_power'];
    // Demand ratchets reach earlier periods; load the engine's tariff-timezone history window
    const localFrom = dateInZone(from, tariff.timezone);
    const currentAnchorMonth = localFrom.day < tariff.billingDay ? -1 : 0;
    const historyMonth = shiftMonth(
        localFrom.year,
        localFrom.month,
        currentAnchorMonth - Math.max(0, tariff.demand.ratchetMonths - 1)
    );
    const historyFrom = localMidnightToUtc(
        {
            year: historyMonth.year,
            month: historyMonth.month,
            day: tariff.billingDay
        },
        tariff.timezone
    );
    const rows = await repo.queryDevicePowerAvg({
        internalIds,
        from: historyFrom,
        to,
        bucket: '15 minutes',
        phaseTag,
        totalTag
    });
    const required = new Set(internalIds);
    const byBucket = new Map<string, Map<number, number>>();
    for (const row of rows) {
        const value = Number(row.avg_w);
        if (!Number.isFinite(value)) continue;
        const key = new Date(row.bucket).toISOString();
        const devices = byBucket.get(key) ?? new Map<number, number>();
        devices.set(row.device, value);
        byBucket.set(key, devices);
    }
    return [...byBucket.entries()]
        .filter(([, devices]) =>
            [...required].every((device) => devices.has(device))
        )
        .map(([at, devices]) => ({
            at: new Date(at),
            value:
                [...required].reduce(
                    (sum, device) => sum + (devices.get(device) ?? 0),
                    0
                ) / 1000,
            unit: tariff.demand!.unit,
            intervalMinutes: 15
        }));
}

// A channel-limited bill filters after the read, so it reads every range to count exactly.
async function billedIncompleteRanges(
    repo: Pick<EnergyRepository, 'queryEmIncompleteRanges'>,
    read: {
        scope: {
            internalIds: readonly number[];
            idMap: Readonly<Record<number, string>>;
        };
        from: Date;
        to: Date;
        channelKeys: ReadonlySet<string> | null;
    }
): Promise<BoundedIncompleteRanges> {
    const ids = read.scope.internalIds;
    const {channelKeys} = read;
    if (!channelKeys) {
        const page = await readOpenRangePage(repo, {...read, ids});
        return boundIncompleteRanges(
            publicIncompleteRanges(page.ranges, read.scope.idMap),
            page.totalCount
        );
    }
    return boundIncompleteRanges(
        publicIncompleteRanges(
            await readOpenRangesToFilter(repo, {...read, ids}),
            read.scope.idMap,
            (device, channel) => channelKeys.has(`${device}|${channel}`)
        )
    );
}
