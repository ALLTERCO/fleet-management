// Reuses report tariff selection and cost engines; adds coverage semantics and authz

import {ENERGY_LIMITS} from '@contracts/energy';
import {
    TARIFF_BANDS,
    type TariffBand,
    type TariffSpec
} from '@contracts/tariff';
import {Injectable} from '@nestjs/common';
import {EnergyQuerySteps} from '@platform/observability/services/energyQueryMetrics';
import RpcError from '@platform/rpc/types/RpcError';
import {DomainError} from '@platform/shared/errors/domainError';

import {GasConversionRepository} from '../../../adapters/repositories/gasConversionRepository';
import {TariffRepository} from '../../../adapters/repositories/tariffRepository';
import {seriesBucketEnd} from '../../utils/energy/seriesBuckets.utils';
import {meteredRowsOrZero} from '../../utils/energyMeteredZero.util';
import {
    addChannelWindow,
    assertCurrency,
    assertMatchingImportExportUnits,
    assertMeterRows,
    BY_TARIFFS,
    cached,
    invalidTariffQuantity,
    newGasLookupCache,
    pricingFoldContext,
    pricingJoinScope,
    pricingPoints,
    pricingQuantityMetric,
    pricingReadTags,
    requiredTariff,
    resolveCounterfactualPrice,
    resolveFallbackTariff,
    tallyExportCredit,
    unavailableAvoidedImportCost
} from '../../utils/energyQueryPricing.util';
import {
    assertTariffQuantity,
    bucketAccumulatorFor,
    emptyDeviceUsage,
    mergeGasDisclosure
} from '../../utils/energyQueryPricingEnergy.util';
import {
    quantityMetricForTags,
    tariffQuantityMetric
} from '../../utils/report/tariffQuantity.utils';
import {
    assertQuantityCoverage,
    assertReturnedQuantityCoverage,
    buildEnergyCostRows,
    buildPerPointPricingPlan,
    resolveQuantityCoverageInterval
} from '../ports/reportPricing.slot';
import {convertGasVolume} from '../report/gasConversion';
import {selectGasProfile} from '../report/gasReportConversion';
import {PricingFold} from './pricingFold';

import type {BillQuoteSeriesBucket} from '@contracts/bill';
import type {
    EnergyQueryParams,
    EnergyQueryPricingSummary
} from '@contracts/energy';
import type {EnergyRepository} from '../../../adapters/repositories/energyRepository';
import type {
    Energy15minCostRow,
    FleetJoinScope
} from '../../../public/types/energy.reportPricing.types';
import type {
    PerPointPricingPlan,
    PerPointTariffResolution
} from '../../../public/types/energy.reportTariffPoints.types';
import type {PricingGroupTariffs} from '../../types/energyPricingFold.types';
import type {
    EnergyPricingPoint,
    EnergyPricingScope,
    EnergyPricingSender,
    EnergyQueryPricingAvoidedImportCost,
    EnergyQueryPricingBandUsage,
    EnergyQueryPricingBucketUsage,
    EnergyQueryPricingDeps,
    EnergyQueryPricingDeviceUsage,
    EnergyQueryPricingUsage,
    PricingPlans,
    PricingPoint,
    PricingSetup
} from '../../types/energyQueryPricing.types';
import type {
    BucketUsageAccumulator,
    BuiltPricing,
    DeviceUsageAccumulator,
    GasLookupCache,
    PricingGroupKey,
    PricingRepo,
    UsageAccumulator
} from '../../types/energyQueryPricingEnergy.types';
import type {Energy15minByChannelRow} from '../../types/energyRepository.types';
import type {TariffQuantityMetric} from '../../types/energyTariffQuantity.types';

const UNPRICED: PerPointTariffResolution = {
    tariff: null,
    pricing: null,
    source: 'unconfigured'
};

/** The quantity coverage gate: a partial window is measured and reported, else it must be whole. */
async function checkQuantityCoverage(
    rawRows: readonly Energy15minByChannelRow[],
    setup: PricingSetup,
    joinScope: FleetJoinScope,
    deps: EnergyQueryPricingDeps
): Promise<void> {
    if (deps.allowPartialQuantityCoverage) {
        const coverage = await resolveQuantityCoverageInterval(
            rawRows,
            setup.from,
            setup.to,
            setup.quantityMetric,
            joinScope,
            {clampToRecorded: deps.clampPartialQuantityCoverage === true}
        );
        deps.captureQuantityCoverage?.(coverage);
    } else {
        await assertQuantityCoverage(
            rawRows,
            setup.from,
            setup.quantityMetric,
            joinScope
        );
    }
}

export async function buildPricingPlans(
    setup: PricingSetup,
    input: {
        repo: Pick<EnergyRepository, 'queryEnergy15minByChannel'>;
        scope: EnergyPricingScope;
        /** The rows a block tariff accumulates over; every row of a block point. */
        rows: readonly Energy15minCostRow[];
        points: readonly PricingPoint[];
        selectedPoints: (
            rows: readonly Energy15minByChannelRow[]
        ) => Energy15minByChannelRow[];
        steps: EnergyQuerySteps;
    }
): Promise<PricingPlans> {
    const {params, quantityMetric, fallback, explicitExportTariff} = setup;
    const plansBuilt = input.steps.start('tariffs');
    const plan = await buildPerPointPricingPlan({
        orgId: setup.orgId,
        deviceMap: setup.deviceMap,
        defaultTariff: fallback.tariff,
        from: setup.from,
        to: setup.to,
        // Only live tariffs use this; each tariff's timezone comes from the shared pricing plan
        rate: {
            tariffMode: 'single',
            tariff: 0,
            dayRate: 0,
            nightRate: 0,
            dayStartHour: 7,
            dayEndHour: 23,
            timezone: fallback.tariff?.timezone ?? null
        },
        tariffRepo: setup.tariffRepo,
        liveRepo: setup.liveRepo,
        strictAssignments: true,
        points: [...input.points],
        rows: input.rows,
        quantityMetric,
        loadHistory: async (historyFrom, historyTo) => {
            const historyRows = await input.repo.queryEnergy15minByChannel({
                internalIds: [...input.scope.internalIds],
                from: historyFrom,
                to: historyTo,
                tags: [quantityMetric.consumptionTag],
                commodity: params.commodity,
                electricalSource: params.electricalSource
            });
            return buildEnergyCostRows(
                input.selectedPoints(historyRows),
                quantityMetric
            );
        }
    });
    const exportPlan = await buildPerPointPricingPlan({
        orgId: setup.orgId,
        deviceMap: setup.deviceMap,
        defaultTariff: explicitExportTariff,
        from: setup.from,
        to: setup.to,
        rate: {
            tariffMode: 'single',
            tariff: 0,
            dayRate: 0,
            nightRate: 0,
            dayStartHour: 7,
            dayEndHour: 23,
            timezone: explicitExportTariff?.timezone ?? null
        },
        tariffRepo: setup.tariffRepo,
        liveRepo: setup.liveRepo,
        strictAssignments: true,
        includeAssignments: explicitExportTariff === null,
        points: input.points.map((point) => ({
            ...point,
            direction: 'export'
        })),
        rows: input.rows,
        quantityMetric
    });
    plansBuilt();
    return {plan, exportPlan, points: [...input.points]};
}

/** What QueryPricing offers its takers. */
interface QueryPricingContract
    extends Pick<
        QueryPricing,
        | 'calculateEnergyQueryPricing'
        | 'preparePricing'
        | 'buildPricingGroups'
        | 'convertGasPricingRow'
    > {}

interface PriceEnergyQueryParams {
    params: EnergyQueryParams;
    sender: EnergyPricingSender;
    repo: PricingRepo;
    scope: EnergyPricingScope;
    deps: EnergyQueryPricingDeps;
    steps: EnergyQuerySteps;
}

@Injectable()
export class QueryPricing implements QueryPricingContract {
    public constructor(
        private readonly tariffRepository: TariffRepository,
        private readonly gasConversionRepository: GasConversionRepository,
        private readonly fold: PricingFold
    ) {}

    public async calculateEnergyQueryPricing(
        params: EnergyQueryParams,
        sender: EnergyPricingSender,
        repo: PricingRepo,
        scope: EnergyPricingScope,
        deps: EnergyQueryPricingDeps = {}
    ): Promise<EnergyQueryPricingSummary> {
        const steps = deps.steps ?? new EnergyQuerySteps();
        try {
            return await this.priceEnergyQuery({
                params,
                sender,
                repo,
                scope,
                deps,
                steps
            });
        } finally {
            if (!deps.steps) steps.record();
        }
    }

    private async priceEnergyQuery({
        params,
        sender,
        repo,
        scope,
        deps,
        steps
    }: PriceEnergyQueryParams): Promise<EnergyQueryPricingSummary> {
        const setup = await this.preparePricing(
            params,
            sender,
            scope,
            deps,
            steps
        );
        const includePoint = deps.includePoint;
        const selectedPoints = (
            candidates: readonly Energy15minByChannelRow[]
        ): Energy15minByChannelRow[] =>
            includePoint
                ? candidates.filter((row) =>
                      includePoint(
                          setup.deviceMap.get(row.device) ?? '',
                          row.channel
                      )
                  )
                : [...candidates];
        const readDone = steps.start('read');
        const measuredRows = selectedPoints(
            deps.measuredRows ??
                (await repo.queryEnergy15minByChannel({
                    internalIds: [...scope.internalIds],
                    from: setup.from,
                    to: setup.to,
                    tags: pricingReadTags(params),
                    commodity: params.commodity,
                    electricalSource: params.electricalSource
                }))
        );
        const readZeroRows = deps.readMeteredZeroRows;
        const rawRows = readZeroRows
            ? await meteredRowsOrZero(measuredRows, async () =>
                  selectedPoints(await readZeroRows(setup.quantityMetric))
              )
            : measuredRows;
        readDone();
        const joinScope = pricingJoinScope(repo, scope);
        await checkQuantityCoverage(rawRows, setup, joinScope, deps);
        const mergeDone = steps.start('merge');
        const rows = buildEnergyCostRows(rawRows, setup.quantityMetric);
        mergeDone();
        const plans = await buildPricingPlans(setup, {
            repo,
            scope,
            rows,
            points: pricingPoints(setup, rows),
            selectedPoints,
            steps
        });
        if (
            setup.quantityMetric.commodity === 'gas' &&
            (setup.explicitExportTariff !== null ||
                plans.exportPlan.hasAssignments)
        ) {
            assertReturnedQuantityCoverage(
                rawRows,
                setup.from,
                setup.quantityMetric,
                rows
                    .filter(
                        (row) => plans.exportPlan.resolve(row).tariff !== null
                    )
                    .map((row) => ({device: row.device, channel: row.channel}))
            );
        }
        const built = await this.buildPricingGroups(setup, plans, rows, {
            deps,
            steps
        });
        const summary = this.fold.foldPricingGroups(
            built.groups.values(),
            pricingFoldContext(setup, plans, built)
        );
        await captureBreakdowns({
            fold: this.fold,
            setup,
            plans,
            built,
            summary,
            repo,
            rows,
            deps
        });
        return summary;
    }

    /** Asserts the request and loads its explicit tariffs, before any energy read. */
    public async preparePricing(
        params: EnergyQueryParams,
        sender: EnergyPricingSender,
        scope: EnergyPricingScope,
        deps: EnergyQueryPricingDeps,
        steps: EnergyQuerySteps
    ): Promise<PricingSetup> {
        assertEnergyQueryPricingRequest(params, sender, deps.allowLongRange);
        const orgId = sender.getOrganizationId();
        if (!orgId) throw RpcError.Unauthorized();
        const quantityMetric = pricingQuantityMetric(params);
        const tariffsLoaded = steps.start('tariffs');
        const tariffRepo = deps.tariffRepo ?? this.tariffRepository;
        const fallback = await resolveFallbackTariff(params, orgId, tariffRepo);
        if (fallback.tariff) {
            assertCurrency(fallback.tariff);
            assertTariffQuantity(fallback.tariff, quantityMetric);
        }
        const explicitExportTariff = params.pricing?.exportTariffId
            ? await requiredTariff(
                  tariffRepo,
                  orgId,
                  params.pricing.exportTariffId
              )
            : null;
        tariffsLoaded();
        if (explicitExportTariff) {
            assertCurrency(explicitExportTariff);
            assertTariffQuantity(explicitExportTariff, quantityMetric);
        }
        if (fallback.tariff && explicitExportTariff) {
            assertMatchingImportExportUnits(
                fallback.tariff,
                explicitExportTariff
            );
        }
        if (explicitExportTariff?.kind === 'block') {
            // Blocks accumulate on metered consumption; exported energy has no block position
            throw new DomainError('ValidationFailed', {
                message:
                    'A stepped (block) tariff prices consumption blocks and cannot price exported energy.',
                field: 'pricing.exportTariffId'
            });
        }
        return {
            params,
            orgId,
            quantityMetric,
            tariffRepo,
            fallback,
            explicitExportTariff,
            from: new Date(params.from),
            to: new Date(params.to),
            scope,
            liveRepo: deps.liveRepo,
            deviceMap: new Map<number, string>(
                Object.entries(scope.idMap).map(([id, shellyID]) => [
                    Number(id),
                    shellyID
                ])
            )
        };
    }

    /** The one per-row pricing loop: live answers, the daily store and its reads all run it. */
    public async buildPricingGroups(
        setup: PricingSetup,
        plans: PricingPlans,
        rows: readonly Energy15minCostRow[],
        opts: {
            deps: EnergyQueryPricingDeps;
            steps: EnergyQuerySteps;
            keyOf?: PricingGroupKey;
        }
    ): Promise<BuiltPricing> {
        assertMeterRows(rows);
        const {deps} = opts;
        const {plan, exportPlan} = plans;
        const {
            orgId,
            quantityMetric,
            deviceMap,
            from,
            to,
            explicitExportTariff
        } = setup;
        const keyOf = opts.keyOf ?? BY_TARIFFS;
        const deviceUsage = new Map<number, DeviceUsageAccumulator>();
        if (deps.captureDeviceUsage) {
            for (const internalId of setup.scope.internalIds) {
                const device = deviceMap.get(internalId);
                if (device)
                    deviceUsage.set(internalId, emptyDeviceUsage(device));
            }
        }
        const seriesBucket = deps.captureBucketUsage
            ? deps.seriesBucket
            : undefined;
        const bucketUsage = new Map<number, BucketUsageAccumulator>();
        // Nothing can price any row, so each row is unpriced without resolving it.
        const unpriceable =
            setup.fallback.tariff === null &&
            explicitExportTariff === null &&
            !plan.hasAssignments &&
            !exportPlan.hasAssignments;
        const windowsWanted = deps.captureChannelWindows !== undefined;
        const costWanted = deps.captureBandUsage !== undefined;
        const built: BuiltPricing = {
            groups: new Map(),
            gasConversions: new Map(),
            covered: [],
            deviceUsage,
            bucketUsage,
            channelWindows: new Map()
        };
        const {channelWindows} = built;
        const gasLookups = newGasLookupCache();

        const priceDone = opts.steps.start('price');
        for (const row of rows) {
            const rawReturned = row.returnedUnits;
            const resolved = unpriceable ? UNPRICED : plan.resolve(row);
            const exportResolution = unpriceable
                ? UNPRICED
                : exportPlan.resolve(row);
            if (resolved.tariff && exportResolution.tariff) {
                assertMatchingImportExportUnits(
                    resolved.tariff,
                    exportResolution.tariff
                );
            }
            // Import and export gas share one service point and calorific value; convert once
            const conversionTariff =
                resolved.tariff ?? exportResolution.tariff ?? null;
            // Only a gas tariff can convert; any other row is billed as read.
            const converted =
                conversionTariff && quantityMetric.commodity === 'gas'
                    ? await this.convertGasPricingRow({
                          row,
                          tariff: conversionTariff,
                          rawMetric: quantityMetric,
                          orgId,
                          deviceExternalId: deviceMap.get(row.device) ?? '',
                          from,
                          to,
                          repo: deps.gasRepo,
                          cache: gasLookups
                      })
                    : {row, disclosure: null};
            const consumed = converted.row.consumptionUnits;
            const returned = converted.row.returnedUnits;
            const device = deps.captureDeviceUsage
                ? deviceUsage.get(row.device)
                : undefined;
            // One list feeds both breakdowns so the series cannot drift from the device rows
            const tallies: UsageAccumulator[] = [];
            if (device) tallies.push(device);
            if (seriesBucket) {
                tallies.push(
                    bucketAccumulatorFor(bucketUsage, row.bucket, seriesBucket)
                );
            }
            for (const tally of tallies) {
                tally.hasMeasurement = true;
                tally.quantity += consumed;
                tally.returnedQuantity += returned;
            }
            mergeGasDisclosure(built.gasConversions, converted.disclosure);
            let exportPrice: number | null = null;
            if (rawReturned > 0) {
                if (!exportResolution.pricing || !exportResolution.tariff) {
                    if (explicitExportTariff) {
                        throw new DomainError('ValidationFailed', {
                            message:
                                'The export tariff does not cover returned energy.',
                            field: 'pricing.exportTariffId'
                        });
                    }
                    // Keep this raw quantity deferred until import conversion is
                    // known, so the public returnedQuantity remains in billedUnit.
                } else {
                    if (exportResolution.tariff.kind === 'block') {
                        throw new DomainError('ValidationFailed', {
                            message:
                                'A stepped (block) tariff prices consumption blocks and cannot price exported energy.',
                            field: 'pricing.exportTariffId'
                        });
                    }
                    assertCurrency(exportResolution.tariff);
                    if (!tariffQuantityMetric(exportResolution.tariff)) {
                        throw invalidTariffQuantity(exportResolution.tariff);
                    }
                    exportPrice = exportResolution.pricing.price;
                    tallyExportCredit(tallies, {
                        tariff: exportResolution.tariff,
                        source: exportResolution.source,
                        credit: this.fold.scaled(returned * exportPrice)
                    });
                    if (windowsWanted)
                        addChannelWindow(channelWindows, {
                            device: row.device,
                            channel: row.channel,
                            direction: 'export',
                            price: exportPrice,
                            band: exportResolution.pricing.band ?? null,
                            quantity: returned
                        });
                }
            }
            const exportUnpriced = rawReturned > 0 && exportPrice === null;
            if (exportUnpriced && windowsWanted)
                addChannelWindow(channelWindows, {
                    device: row.device,
                    channel: row.channel,
                    direction: 'export',
                    price: null,
                    band: null,
                    quantity: returned
                });
            if (exportUnpriced) {
                for (const tally of tallies) {
                    tally.unpricedReturnedQuantity += returned;
                }
            }
            const importPricing =
                resolved.pricing && resolved.tariff ? resolved.pricing : null;
            const tariffs: PricingGroupTariffs = {
                importTariff: importPricing ? resolved.tariff : null,
                importSource: resolved.source,
                exportTariff: exportResolution.tariff,
                exportSource: exportResolution.source
            };
            const key = keyOf(converted.row, tariffs);
            let group = built.groups.get(key);
            if (!group) {
                group = this.fold.emptyPricingGroup(tariffs);
                built.groups.set(key, group);
            }
            this.fold.addPricedRow(group, {
                consumed,
                returned,
                hasReturned: rawReturned > 0,
                importPricing,
                exportPrice
            });
            if (!importPricing || !resolved.tariff) {
                if (windowsWanted)
                    addChannelWindow(channelWindows, {
                        device: row.device,
                        channel: row.channel,
                        direction: 'import',
                        price: null,
                        band: null,
                        quantity: consumed
                    });
                for (const tally of tallies) tally.unpricedQuantity += consumed;
                continue;
            }
            if (!tariffQuantityMetric(resolved.tariff)) {
                throw invalidTariffQuantity(resolved.tariff);
            }
            assertCurrency(resolved.tariff);
            const rowCost = tallies.length
                ? this.fold.scaled(consumed * importPricing.price)
                : 0n;
            for (const tally of tallies) {
                tally.importConfigured = true;
                tally.pricedQuantity += consumed;
                tally.cost += rowCost;
                tally.currencies.add(resolved.tariff.currency);
                tally.assignmentSources.add(resolved.source);
                if (importPricing.estimated) {
                    tally.estimatedQuantity += consumed;
                }
                if (typeof resolved.tariff.id === 'number') {
                    tally.tariffIds.add(resolved.tariff.id);
                }
            }
            if (costWanted) {
                built.covered.push({
                    row: converted.row,
                    pricing: importPricing
                });
            }
            if (windowsWanted)
                addChannelWindow(channelWindows, {
                    device: row.device,
                    channel: row.channel,
                    direction: 'import',
                    price: importPricing.price,
                    band: importPricing.band ?? null,
                    quantity: consumed
                });
        }
        priceDone();
        return built;
    }

    /** Gas volume must be converted to energy before feed-in pricing; never relabel raw m3 */
    public async convertGasPricingRow(input: {
        row: Energy15minCostRow;
        tariff: TariffSpec;
        rawMetric: TariffQuantityMetric;
        orgId: string;
        deviceExternalId: string;
        from: Date;
        to: Date;
        repo?: EnergyQueryPricingDeps['gasRepo'];
        // Reuses lookups across the rows of one pricing call.
        cache?: GasLookupCache;
    }) {
        const configured = tariffQuantityMetric(input.tariff);
        if (!configured) throw invalidTariffQuantity(input.tariff);
        if (configured.requiresConversion !== 'gas') {
            return {row: input.row, disclosure: null};
        }
        if (
            input.rawMetric.commodity !== 'gas' ||
            input.rawMetric.billedUnit !== 'm3'
        ) {
            throw invalidTariffQuantity(input.tariff);
        }
        if (
            Math.abs(input.row.consumptionUnits) <= 1e-12 &&
            Math.abs(input.row.returnedUnits) <= 1e-12
        ) {
            return {row: input.row, disclosure: null};
        }
        const repo = input.repo ?? this.gasConversionRepository;
        const fromDay = input.from.toISOString().slice(0, 10);
        const toDay = new Date(input.to.getTime() - 1)
            .toISOString()
            .slice(0, 10);
        const lookup = {
            orgId: input.orgId,
            deviceExternalId: input.deviceExternalId,
            channel: input.row.channel
        };
        const profileKey = `${input.deviceExternalId}|${input.row.channel}`;
        const listProfiles = repo.listProfiles?.bind(repo);
        const profile = listProfiles
            ? selectGasProfile(
                  await cached(input.cache?.profileLists, profileKey, () =>
                      listProfiles({
                          ...lookup,
                          from: new Date(input.from.getTime() - 86_400_000)
                              .toISOString()
                              .slice(0, 10),
                          to: new Date(input.to.getTime() + 86_400_000)
                              .toISOString()
                              .slice(0, 10)
                      })
                  ),
                  input.row.bucket,
                  configured.billedUnit,
                  input.deviceExternalId,
                  input.row.channel
              )
            : await cached(input.cache?.profiles, profileKey, () =>
                  repo.resolveProfile({...lookup, from: fromDay, to: toDay})
              );
        if (profile?.billedUnit !== configured.billedUnit) {
            throw new DomainError('ValidationFailed', {
                message: `Gas conversion profile billed unit '${profile?.billedUnit ?? 'missing'}' does not match tariff unit '${configured.billedUnit}'.`,
                field: 'gasConversion'
            });
        }
        const values = await cached(
            input.cache?.calorificValues,
            profile.pricingZoneId,
            () =>
                repo.resolveCalorificValues({
                    orgId: input.orgId,
                    pricingZoneId: profile.pricingZoneId,
                    from: new Date(input.from.getTime() - 86_400_000)
                        .toISOString()
                        .slice(0, 10),
                    to: toDay
                })
        );
        const consumption = convertGasQuantity(
            input.row.consumptionUnits,
            input.row.bucket,
            profile,
            values
        );
        const returned = convertGasQuantity(
            input.row.returnedUnits,
            input.row.bucket,
            profile,
            values
        );
        const result = consumption.result ?? returned.result!;
        return {
            row: {
                ...input.row,
                consumptionUnits: consumption.quantity,
                returnedUnits: returned.quantity
            },
            disclosure: {
                profileId: result.disclosure.profileId,
                profileRevision: result.disclosure.profileRevision,
                billedUnit: result.disclosure.billedUnit,
                calorificValueIds: result.disclosure.calorificValues.map(
                    (v) => v.id
                ),
                calorificValueRevisions: result.disclosure.calorificValues.map(
                    (v) => v.revision
                )
            }
        };
    }
}

// Bill.Quote lines sum their rows under rule R, so each rounds the way the summary does.
async function captureBreakdowns(input: {
    fold: PricingFold;
    setup: PricingSetup;
    plans: PricingPlans;
    built: BuiltPricing;
    summary: EnergyQueryPricingSummary;
    repo: Pick<EnergyRepository, 'queryEnergy15minByChannel'>;
    rows: readonly Energy15minCostRow[];
    deps: EnergyQueryPricingDeps;
}): Promise<void> {
    const {fold, setup, built, summary, deps} = input;
    const seriesBucket = deps.captureBucketUsage
        ? deps.seriesBucket
        : undefined;
    const billedUnit = summary.billedUnit;
    deps.captureDeviceUsage?.(
        buildDeviceUsageBreakdown(fold, built.deviceUsage, billedUnit)
    );
    if (seriesBucket && deps.captureBucketUsage) {
        deps.captureBucketUsage(
            buildBucketUsageSeries(
                fold,
                built.bucketUsage,
                billedUnit,
                seriesBucket
            )
        );
    }
    if (deps.captureBandUsage) {
        deps.captureBandUsage(
            buildBandUsage(fold, built.covered, summary.currency)
        );
    }
    deps.captureChannelWindows?.([...built.channelWindows.values()]);
    await captureAvoidedImport(input);
}

async function captureAvoidedImport(input: {
    fold: PricingFold;
    setup: PricingSetup;
    plans: PricingPlans;
    summary: EnergyQueryPricingSummary;
    repo: Pick<EnergyRepository, 'queryEnergy15minByChannel'>;
    rows: readonly Energy15minCostRow[];
    deps: EnergyQueryPricingDeps;
}): Promise<void> {
    const {fold, setup, summary, deps} = input;
    if (!deps.captureAvoidedImportCost) return;
    deps.captureAvoidedImportCost(
        await estimateAvoidedImportCost(fold, {
            generationPoints: deps.generationPoints ?? [],
            billedPoints: input.plans.points,
            deviceMap: setup.deviceMap,
            repo: input.repo,
            rows: input.rows,
            plan: input.plans.plan,
            from: setup.from,
            to: setup.to,
            params: setup.params,
            quantityMetric: setup.quantityMetric,
            status: summary.status,
            currency: summary.currency,
            billedUnit: summary.billedUnit,
            tariffIds: new Set(summary.tariffIds)
        })
    );
}

/** Fail closed before Energy.Query performs its normal (potentially large) read. */
export function assertEnergyQueryPricingRequest(
    params: EnergyQueryParams,
    sender: EnergyPricingSender,
    allowLongRange = false
): void {
    if (!params.pricing) {
        throw DomainError.invalidParams('pricing selector is required');
    }
    for (const [field, tariffId] of Object.entries({
        tariffId: params.pricing.tariffId,
        exportTariffId: params.pricing.exportTariffId
    })) {
        if (
            tariffId !== undefined &&
            (!Number.isInteger(tariffId) ||
                tariffId < 1 ||
                tariffId > ENERGY_LIMITS.maxTariffId)
        ) {
            throw DomainError.invalidParams(
                `pricing.${field} must be an integer from 1 to ${ENERGY_LIMITS.maxTariffId}`
            );
        }
    }
    if (!sender.hasCrudPermission?.('reports', 'read')) {
        throw new DomainError('PermissionDenied');
    }
    const metric =
        params.commodity === undefined
            ? null
            : quantityMetricForTags(params.commodity, params.tags);
    if (!metric) {
        throw DomainError.invalidParams(
            'pricing requires one supported commodity quantity tag'
        );
    }
    if (
        params.commodity === 'electricity' &&
        params.electricalSource !== 'ac_mains'
    ) {
        throw DomainError.invalidParams(
            "electricity pricing requires electricalSource='ac_mains'"
        );
    }
    const from = new Date(params.from);
    const to = new Date(params.to);
    if (
        !allowLongRange &&
        to.getTime() - from.getTime() > ENERGY_LIMITS.maxRangeMsSummary
    ) {
        throw new DomainError('ValidationFailed', {
            message: 'Energy pricing is limited to 30 days per query',
            field: 'range'
        });
    }
}

function convertGasQuantity(
    volume: number,
    bucket: Date | string,
    profile: Parameters<typeof convertGasVolume>[0]['profile'],
    values: Parameters<typeof convertGasVolume>[0]['calorificValues']
) {
    if (Math.abs(volume) <= 1e-12) return {quantity: 0, result: null};
    const result = convertGasVolume({
        profile,
        calorificValues: values,
        rows: [{bucket, volume}]
    });
    return {quantity: result.billedQuantity, result};
}

/** Coverage wording differs between device row and time bucket; the arithmetic must not */
interface UsageWarningCopy {
    noMeasurement: string;
    importNotConfigured: string;
    partiallyPriced: string;
    notConfigured: string;
    exportNotConfigured: string;
}

const DEVICE_USAGE_COPY: UsageWarningCopy = {
    noMeasurement:
        'No measured utility quantity was found for this device and period.',
    importNotConfigured:
        'No import tariff assignment covers this device quantity.',
    partiallyPriced:
        'Some measured device quantity is not covered by an import tariff.',
    notConfigured: 'No tariff assignment covers this device.',
    exportNotConfigured:
        'Returned device quantity is not fully covered by an export tariff.'
};

const BUCKET_USAGE_COPY: UsageWarningCopy = {
    noMeasurement: 'No measured utility quantity was found for this bucket.',
    importNotConfigured:
        'No import tariff assignment covers this bucket quantity.',
    partiallyPriced:
        'Some measured quantity in this bucket is not covered by an import tariff.',
    notConfigured: 'No tariff assignment covers this bucket.',
    exportNotConfigured:
        'Returned quantity in this bucket is not fully covered by an export tariff.'
};

/** Only place a tally becomes a usage row; unpriced stays null, never a confident zero */
function buildUsageRow(
    fold: PricingFold,
    item: UsageAccumulator,
    billedUnit: string,
    copy: UsageWarningCopy
): EnergyQueryPricingUsage {
    const usageAuthoritative =
        item.hasMeasurement &&
        item.unpricedQuantity <= 1e-12 &&
        (item.quantity <= 1e-12 || item.importConfigured);
    const exportAuthoritative =
        item.returnedQuantity <= 1e-12 ||
        (item.exportConfigured && item.unpricedReturnedQuantity <= 1e-12);
    const configured = item.importConfigured || item.exportConfigured;
    const hasMissingQuantity =
        item.unpricedQuantity > 1e-12 || item.unpricedReturnedQuantity > 1e-12;
    const status: EnergyQueryPricingSummary['status'] =
        !item.hasMeasurement || !configured
            ? 'unconfigured'
            : hasMissingQuantity
              ? 'partial'
              : 'priced';
    const currency =
        item.currencies.values().next().value ??
        item.exportCurrencies.values().next().value ??
        null;
    const usageCharge = usageAuthoritative
        ? fold.exactMoney(item.cost, currency)
        : null;
    const exportCredit = exportAuthoritative
        ? fold.exactMoney(item.exportCredit, currency)
        : null;
    const missingConfigurationReasons: string[] = [];
    const warnings: Array<{code: string; message: string}> = [];
    const warn = (code: string, message: string) => {
        if (missingConfigurationReasons.includes(code)) return;
        missingConfigurationReasons.push(code);
        warnings.push({code, message});
    };
    if (!item.hasMeasurement) {
        warn('no_measured_quantity', copy.noMeasurement);
    } else if (!item.importConfigured && item.quantity > 1e-12) {
        warn('tariff_not_configured', copy.importNotConfigured);
    } else if (item.unpricedQuantity > 1e-12) {
        warn('partially_priced', copy.partiallyPriced);
    } else if (!configured) {
        warn('tariff_not_configured', copy.notConfigured);
    }
    if (item.unpricedReturnedQuantity > 1e-12) {
        warn('export_tariff_not_configured', copy.exportNotConfigured);
    }
    return {
        status,
        currency,
        billedUnit,
        quantity: fold.quantity(item.quantity),
        pricedQuantity: fold.quantity(item.pricedQuantity),
        unpricedQuantity: fold.quantity(item.unpricedQuantity),
        returnedQuantity: fold.quantity(item.returnedQuantity),
        usageCharge,
        coveredUsageCharge: fold.exactMoney(item.cost, currency),
        exportCredit,
        netUsageCharge:
            usageCharge !== null && exportCredit !== null
                ? fold.exactNetMoney(item.cost, item.exportCredit, currency)
                : null,
        estimatedQuantity: fold.quantity(item.estimatedQuantity),
        tariffIds: [...item.tariffIds].sort((a, b) => a - b),
        exportTariffIds: [...item.exportTariffIds].sort((a, b) => a - b),
        assignmentSources: [...item.assignmentSources].sort(),
        exportAssignmentSources: [...item.exportAssignmentSources].sort(),
        warnings,
        missingConfigurationReasons
    };
}

function buildDeviceUsageBreakdown(
    fold: PricingFold,
    accumulators: ReadonlyMap<number, DeviceUsageAccumulator>,
    billedUnit: string
): EnergyQueryPricingDeviceUsage[] {
    return [...accumulators.values()]
        .map((item) => ({
            device: item.device,
            ...buildUsageRow(fold, item, billedUnit, DEVICE_USAGE_COPY)
        }))
        .sort((left, right) => left.device.localeCompare(right.device));
}

/** Usage only; standing, demand, component and tax amounts stay on the whole bill */
function buildBucketUsageSeries(
    fold: PricingFold,
    accumulators: ReadonlyMap<number, BucketUsageAccumulator>,
    billedUnit: string,
    seriesBucket: BillQuoteSeriesBucket
): EnergyQueryPricingBucketUsage[] {
    return [...accumulators.entries()]
        .sort(([left], [right]) => left - right)
        .map(([, item]) => ({
            bucketStart: item.bucketStart.toISOString(),
            bucketEnd: seriesBucketEnd(
                item.bucketStart,
                seriesBucket
            ).toISOString(),
            ...buildUsageRow(fold, item, billedUnit, BUCKET_USAGE_COPY)
        }));
}

interface AvoidedImportCostRequest {
    generationPoints: readonly EnergyPricingPoint[];
    billedPoints: ReadonlyArray<{deviceExternalId: string; channel: number}>;
    deviceMap: ReadonlyMap<number, string>;
    repo: Pick<EnergyRepository, 'queryEnergy15minByChannel'>;
    rows: readonly Energy15minCostRow[];
    plan: PerPointPricingPlan;
    from: Date;
    to: Date;
    params: EnergyQueryParams;
    quantityMetric: TariffQuantityMetric;
    status: EnergyQueryPricingSummary['status'];
    currency: string | null;
    billedUnit: string;
    tariffIds: ReadonlySet<number>;
}

/** Counterfactual import cost of self-consumed energy; any missing input gives null */
async function estimateAvoidedImportCost(
    fold: PricingFold,
    req: AvoidedImportCostRequest
): Promise<EnergyQueryPricingAvoidedImportCost> {
    const unavailable = (code: string, message: string) =>
        unavailableAvoidedImportCost(req.billedUnit, req.currency, [
            {code, message}
        ]);
    if (req.quantityMetric.commodity !== 'electricity') {
        return unavailable(
            'counterfactual_unsupported_commodity',
            'Self-consumption avoided cost is defined for electricity only.'
        );
    }
    if (req.generationPoints.length === 0) {
        return unavailable(
            'generation_not_identified',
            'No on-site generation metering point with a generation logical-meter role was found inside this scope.'
        );
    }
    const billed = new Set(
        req.billedPoints.map(
            (point) => `${point.deviceExternalId}|${point.channel}`
        )
    );
    const overlapping = req.generationPoints.find((point) =>
        billed.has(`${point.device}|${point.channel}`)
    );
    if (overlapping) {
        return unavailable(
            'generation_point_is_billed',
            `Generation point ${overlapping.device}|${overlapping.channel} is also priced as billed consumption in this quote, so its energy cannot also be counted as avoided import.`
        );
    }
    if (req.status !== 'priced') {
        return unavailable(
            'import_pricing_incomplete',
            'Import pricing is not fully configured for this window, so there is no effective import price to value self-consumption at.'
        );
    }
    if (req.tariffIds.size !== 1) {
        return unavailable(
            'multiple_import_tariffs',
            'This scope resolves to more than one import tariff, so Fleet will not pick one to value avoided import at.'
        );
    }
    const internalIdOf = new Map(
        [...req.deviceMap.entries()].map(([internalId, external]) => [
            external,
            internalId
        ])
    );
    const generationKeys = new Set<string>();
    const generationIds = new Set<number>();
    for (const point of req.generationPoints) {
        const internalId = internalIdOf.get(point.device);
        if (internalId === undefined) continue;
        generationIds.add(internalId);
        generationKeys.add(`${internalId}|${point.channel}`);
    }
    if (generationIds.size === 0) {
        return unavailable(
            'generation_not_in_scope',
            'The identified generation meters are outside the authorized scope of this quote.'
        );
    }
    const generationRows = await req.repo.queryEnergy15minByChannel({
        internalIds: [...generationIds],
        from: req.from,
        to: req.to,
        tags: [req.quantityMetric.consumptionTag],
        commodity: req.params.commodity,
        electricalSource: req.params.electricalSource
    });
    const generationByBucket = new Map<string, number>();
    let generationTotal = 0;
    for (const row of buildEnergyCostRows(generationRows, req.quantityMetric)) {
        if (!generationKeys.has(`${row.device}|${row.channel}`)) continue;
        const bucket = new Date(row.bucket).toISOString();
        generationByBucket.set(
            bucket,
            (generationByBucket.get(bucket) ?? 0) + row.consumptionUnits
        );
        generationTotal += row.consumptionUnits;
    }
    if (generationByBucket.size === 0) {
        return unavailable(
            'no_generation_measurement',
            'The identified generation meters recorded no energy for this window.'
        );
    }
    const exportedByBucket = new Map<string, number>();
    let exportedTotal = 0;
    for (const row of req.rows) {
        if (row.returnedUnits <= 0) continue;
        const bucket = new Date(row.bucket).toISOString();
        exportedByBucket.set(
            bucket,
            (exportedByBucket.get(bucket) ?? 0) + row.returnedUnits
        );
        exportedTotal += row.returnedUnits;
    }
    // One tariff covers the scope, so any real billed point gives the same interval price
    const reference = req.rows[0];
    if (!reference) {
        return unavailable(
            'no_billed_measurement',
            'This quote priced no measured import, so there is no resolved import price to value self-consumption at.'
        );
    }
    let selfConsumedTotal = 0;
    let avoidedCost = 0;
    for (const [bucket, generated] of generationByBucket) {
        const selfConsumed = generated - (exportedByBucket.get(bucket) ?? 0);
        if (!(selfConsumed > 0)) continue;
        const resolution = resolveCounterfactualPrice(req.plan, {
            device: reference.device,
            channel: reference.channel,
            bucket,
            consumptionUnits: selfConsumed,
            returnedUnits: 0
        });
        if (resolution === null) {
            return unavailable(
                'import_price_unresolved',
                `Fleet could not resolve an effective import price for ${bucket}, so the avoided cost is unknown rather than zero.`
            );
        }
        if (resolution.tariff.kind === 'block') {
            return unavailable(
                'block_tariff_counterfactual',
                'A stepped (block) import tariff prices cumulative consumption, so the price the avoided energy would have paid depends on a block position that did not occur. Fleet will not guess it.'
            );
        }
        selfConsumedTotal += selfConsumed;
        avoidedCost += selfConsumed * resolution.pricing.price;
    }
    return {
        status: 'estimated',
        currency: req.currency,
        billedUnit: req.billedUnit,
        generationQuantity: fold.quantity(generationTotal),
        exportedQuantity: fold.quantity(exportedTotal),
        selfConsumedQuantity: fold.quantity(selfConsumedTotal),
        avoidedCost: fold.money(avoidedCost, req.currency),
        tariffIds: [...req.tariffIds].sort((a, b) => a - b),
        warnings: [
            {
                code: 'counterfactual_estimate',
                message:
                    'Avoided import cost is an estimate of a cost that was never billed. It is not part of usageCharge, exportCredit or netCost.'
            }
        ],
        missingConfigurationReasons: []
    };
}

/** Vocabulary order, so a chart's slices do not reorder between quotes. */
function buildBandUsage(
    fold: PricingFold,
    covered: BuiltPricing['covered'],
    currency: string | null | undefined
): EnergyQueryPricingBandUsage[] {
    const perBand = new Map<
        TariffBand,
        {consumptionKWh: number; cost: bigint}
    >();
    for (const {row, pricing} of covered) {
        if (!pricing.band) continue;
        const totals = perBand.get(pricing.band) ?? {
            consumptionKWh: 0,
            cost: 0n
        };
        totals.consumptionKWh += row.consumptionUnits;
        totals.cost += fold.scaled(row.consumptionUnits * pricing.price);
        perBand.set(pricing.band, totals);
    }
    const items: EnergyQueryPricingBandUsage[] = [];
    for (const band of TARIFF_BANDS) {
        const totals = perBand.get(band);
        if (!totals) continue;
        items.push({
            band,
            quantity: fold.quantity(totals.consumptionKWh),
            usageCharge: fold.exactMoney(totals.cost, currency),
            averagePrice:
                Math.abs(totals.consumptionKWh) > 1e-12
                    ? fold.unscaled(totals.cost) / totals.consumptionKWh
                    : null
        });
    }
    return items;
}
