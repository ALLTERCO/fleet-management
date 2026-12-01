// Per-channel tariff pricing: a Shelly Pro 3EM in monophase profile can have a
// different tariff on each channel. Resolves each (device, channel) to its
// most-specific tariff (channel > device > dashboard default) and prices it.

import {Injectable} from '@nestjs/common';

import RpcError from '../../../../../platform/rpc/types/RpcError';
import {LiveTariffRepository} from '../../../../energy/adapters/repositories/liveTariffRepository';
import {TariffRepository} from '../../../../energy/adapters/repositories/tariffRepository';
import {EnergyReportReadFacade} from '../../../../energy/public/facade/energy.reportRead.facade';
import {
    blockAccumulationStart,
    type LiveSeries,
    resolveBucketPricing,
    sortLiveSeries
} from './energyReportCost';
import {isDayHour, type RateContext, resolveEnergyRate} from './rowEconomics';

import type {
    TariffResolutionPoint,
    TariffResolvedAssignment,
    TariffSpec
} from '../../../../../types/api/tariff';
import type {
    BlockPriceIndex,
    TariffQuantityMetric
} from '../../../../energy/public/types/energy.reportRead.types';
import type {
    BucketPricing,
    Energy15minCostRow,
    LivePriceReader,
    PerPointPricingPlan,
    PerPointTariffResolution,
    PerPointTariffSource,
    PointTariffSelection,
    TariffReader
} from '../../../public/types/reports.pricing.types';
import type {CostPriceResolver} from '../../utils/report/energyCostEngine';

export type {
    LivePriceReader,
    PerPointPricingPlan,
    PerPointTariffResolution,
    PerPointTariffSource,
    PointTariffSelection,
    TariffReader
};

export interface PerPointResolverRequest {
    orgId: string;
    deviceMap: Map<number, string>; // internal id -> external (shelly) id
    defaultTariff: TariffSpec | null; // dashboard/explicit tariff, the fallback
    from: Date;
    to: Date;
    rate: RateContext; // day/night boundary for live-tariff buckets
    tariffRepo?: TariffReader;
    liveRepo?: LivePriceReader;
    /**
     * Fail when an assignment points at a tariff that no longer exists.
     * Reports retain their legacy fallback behaviour; read APIs that present
     * authoritative pricing enable this so stale configuration is visible.
     */
    strictAssignments?: boolean;
    /** Export pricing supplies a separate tariff and must not reuse import assignments. */
    includeAssignments?: boolean;
    /** Exact device/channel points present in the energy rows. */
    points?: readonly TariffResolutionPoint[];
    /**
     * The 15-minute rows this plan will price. Block tariffs bill cumulative
     * period usage, so they need the whole set up front, not row by row.
     */
    rows?: readonly Energy15minCostRow[];
    /** The commodity/unit of every row in this pricing pass. */
    quantityMetric?: TariffQuantityMetric;
    /**
     * Reads rows earlier than `from`. A block tariff whose report starts
     * mid-period needs the period-to-date usage before it, or the blocks
     * restart at zero and the period is undercharged.
     */
    loadHistory?: (
        from: Date,
        to: Date
    ) => Promise<readonly Energy15minCostRow[]>;
}

/** What EnergyReportTariffPoints offers its takers. */
export interface EnergyReportTariffPointsContract
    extends Pick<
        EnergyReportTariffPoints,
        'buildPerPointPricingPlan' | 'buildPerPointResolver'
    > {}

@Injectable()
export class EnergyReportTariffPoints
    implements EnergyReportTariffPointsContract
{
    public constructor(
        private readonly tariffs: TariffRepository,
        private readonly liveTariffs: LiveTariffRepository,
        private readonly energy: EnergyReportReadFacade
    ) {}

    /**
     * Loads the same tariff assignment and live-price state used by reports, but
     * keeps uncovered rows explicit. Energy.Query uses this plan to report partial
     * coverage instead of turning an absent tariff into a zero price.
     */
    public async buildPerPointPricingPlan(
        req: PerPointResolverRequest
    ): Promise<PerPointPricingPlan> {
        const tariffRepo = req.tariffRepo ?? this.tariffs;
        const resolved =
            req.includeAssignments === false || !req.points?.length
                ? []
                : await tariffRepo.resolveAssignments(req.orgId, req.points);
        // Direction is part of the pricing identity. Older readers/fakes that omit
        // it are import-only; they must never become an accidental feed-in tariff.
        const requested = new Set(
            (req.points ?? []).map(
                (point) =>
                    `${point.deviceExternalId}|${point.channel}|${point.direction ?? 'import'}`
            )
        );
        const resolutions = resolved.filter((resolution) =>
            requested.has(
                `${resolution.deviceExternalId}|${resolution.channel}|${resolution.direction ?? 'import'}`
            )
        );
        const specs = await loadTariffs(tariffRepo, req.orgId, resolutions);
        if (req.strictAssignments) {
            const missing = resolutions.find(
                (resolution) =>
                    resolution.tariffId != null &&
                    !specs.has(resolution.tariffId)
            );
            if (missing) {
                throw RpcError.NotFound('tariff', String(missing.tariffId));
            }
        }
        const liveSeries = await this.loadLiveSeries({
            req,
            tariffs: [...specs.values(), req.defaultTariff].filter(
                (t): t is TariffSpec => t !== null
            )
        });
        // The first resolution of each channel, as a scan from the start finds it.
        const byChannel = new Map<string, TariffResolvedAssignment>();
        for (const resolution of resolutions) {
            const key = `${resolution.deviceExternalId}|${resolution.channel}`;
            if (!byChannel.has(key)) byChannel.set(key, resolution);
        }
        // The selection depends only on the device and channel, so each is chosen once.
        const selections = new Map<number, Map<number, PointTariffSelection>>();
        const selectTariff = (
            row: Energy15minCostRow
        ): PointTariffSelection => {
            let byDeviceChannel = selections.get(row.device);
            if (!byDeviceChannel) {
                byDeviceChannel = new Map();
                selections.set(row.device, byDeviceChannel);
            }
            let selection = byDeviceChannel.get(row.channel);
            if (!selection) {
                selection = this.selectPointTariff(req, byChannel, specs, row);
                byDeviceChannel.set(row.channel, selection);
            }
            return selection;
        };
        const blockIndexes = await this.buildPointBlockIndexes({
            req,
            selectTariff
        });
        const pricingByTariff = new Map<
            TariffSpec,
            Map<number, BucketPricing>
        >();
        const priceAt = (
            tariff: TariffSpec,
            bucket: Date | string
        ): BucketPricing =>
            resolveBucketPricing(tariff, bucket, {
                series: (tariff.id != null && liveSeries.get(tariff.id)) || [],
                rate: {...req.rate, timezone: tariff.timezone},
                blocks: blockIndexes.get(tariff) ?? null
            });

        return {
            hasAssignments: resolutions.some(
                (resolution) => resolution.tariffId != null
            ),
            select(device, channel) {
                return selectTariff({
                    device,
                    channel,
                    bucket: '',
                    consumptionUnits: 0,
                    returnedUnits: 0
                });
            },
            resolve(row) {
                const selection = selectTariff(row);
                const {tariff} = selection;
                if (!tariff) {
                    return {
                        tariff: null,
                        pricing: null,
                        source: 'unconfigured'
                    };
                }
                let byInstant = pricingByTariff.get(tariff);
                if (!byInstant) {
                    byInstant = new Map();
                    pricingByTariff.set(tariff, byInstant);
                }
                const instant = new Date(row.bucket).getTime();
                let pricing = byInstant.get(instant);
                if (!pricing) {
                    pricing = priceAt(tariff, row.bucket);
                    byInstant.set(instant, pricing);
                }
                return {...selection, pricing};
            }
        };
    }

    // Returns a resolver when device/channel assignments exist, else null (the
    // caller then uses the single default tariff path).
    public async buildPerPointResolver(
        req: PerPointResolverRequest
    ): Promise<CostPriceResolver | null> {
        const plan = await this.buildPerPointPricingPlan(req);
        if (!plan.hasAssignments) return null;

        return (row): BucketPricing => {
            const resolved = plan.resolve(row);
            if (!resolved.pricing) {
                // No assignment and no default tariff; bill at the report's inline
                // rate (the legacy path), never a silent €0.
                const at = new Date(row.bucket);
                return {
                    price: resolveEnergyRate(at, req.rate),
                    isDay: isDayHour(at, req.rate)
                };
            }
            return resolved.pricing;
        };
    }

    private async loadLiveSeries(input: {
        req: PerPointResolverRequest;
        tariffs: readonly TariffSpec[];
    }): Promise<LiveSeriesMap> {
        const out: LiveSeriesMap = new Map();
        const liveRepo = input.req.liveRepo ?? this.liveTariffs;
        for (const t of input.tariffs) {
            if (
                t.kind === 'live' &&
                typeof t.id === 'number' &&
                !out.has(t.id)
            ) {
                const prices = await liveRepo.getPrices(
                    t.id,
                    input.req.from,
                    input.req.to
                );
                out.set(t.id, sortLiveSeries(prices));
            }
        }
        return out;
    }

    /**
     * Most-specific tariff for a row and where it came from. Shared by the block
     * pre-pass and the per-row resolve so both partition the rows identically.
     */
    private selectPointTariff(
        req: PerPointResolverRequest,
        byChannel: ReadonlyMap<string, TariffResolvedAssignment>,
        specs: ReadonlyMap<number, TariffSpec>,
        row: Energy15minCostRow
    ): PointTariffSelection {
        const ext = req.deviceMap.get(row.device) ?? '';
        const resolution = byChannel.get(`${ext}|${row.channel}`);
        const tariff =
            resolution && !resolution.ambiguous && resolution.tariffId != null
                ? (specs.get(resolution.tariffId) ?? null)
                : resolution?.ambiguous
                  ? null
                  : req.defaultTariff;
        if (!tariff) return {tariff: null, source: 'unconfigured'};
        if (req.quantityMetric) {
            this.assertTariffPricesMetric(tariff, req.quantityMetric);
        }
        return {
            tariff,
            source: resolution?.scopeLevel
                ? (`${resolution.scopeLevel}-assignment` as PerPointTariffSource)
                : 'fallback'
        };
    }

    private assertTariffPricesMetric(
        tariff: TariffSpec,
        requested: TariffQuantityMetric
    ): void {
        const configured = this.energy.tariffQuantityMetric(tariff);
        if (
            !configured ||
            configured.commodity !== requested.commodity ||
            (configured.billedUnit !== requested.billedUnit &&
                !(
                    requested.commodity === 'gas' &&
                    configured.requiresConversion === 'gas'
                ))
        ) {
            throw RpcError.Domain('ValidationFailed', {
                message:
                    `Tariff ${tariff.id ?? '(unsaved)'} does not price ` +
                    `${requested.commodity} in ${requested.billedUnit}.`,
                field: 'tariff.billedUnit'
            });
        }
    }

    /**
     * One block index per block tariff in play, built from the rows that tariff
     * actually prices. Each tariff carries its own zone and billing day, so the
     * history read reaches back to the earliest anchor among them and every index
     * then groups by its own period.
     */
    private async buildPointBlockIndexes(input: {
        req: PerPointResolverRequest;
        selectTariff: (row: Energy15minCostRow) => {tariff: TariffSpec | null};
    }): Promise<Map<TariffSpec, BlockPriceIndex>> {
        const {req} = input;
        const rows = req.rows ?? [];
        const blockTariffs = new Set<TariffSpec>();
        for (const row of rows) {
            const {tariff} = input.selectTariff(row);
            if (tariff?.kind === 'block' && tariff.blocks)
                blockTariffs.add(tariff);
        }
        const indexes = new Map<TariffSpec, BlockPriceIndex>();
        if (blockTariffs.size === 0) return indexes;

        const anchor = [...blockTariffs]
            .map((tariff) => blockAccumulationStart(tariff, req.from))
            .reduce((earliest, at) => (at < earliest ? at : earliest));
        const history =
            anchor < req.from && req.loadHistory
                ? await req.loadHistory(anchor, req.from)
                : [];
        const allRows = [...history, ...rows];

        for (const tariff of blockTariffs) {
            const owned = allRows.filter(
                (row) => input.selectTariff(row).tariff === tariff
            );
            indexes.set(
                tariff,
                this.energy.buildBlockPriceIndex({
                    blocks: tariff.blocks!,
                    timezone: tariff.timezone,
                    billingDay: tariff.billingDay,
                    buckets: this.energy.blockBucketsFromRows(owned, (at) =>
                        this.energy.tariffContractCovers(tariff, at)
                    )
                })
            );
        }
        return indexes;
    }
}

async function loadTariffs(
    repo: TariffReader,
    orgId: string,
    resolutions: readonly TariffResolvedAssignment[]
): Promise<Map<number, TariffSpec>> {
    const out = new Map<number, TariffSpec>();
    for (const id of new Set(
        resolutions
            .map((resolution) => resolution.tariffId)
            .filter((id): id is number => id != null)
    )) {
        const t = await repo.get(orgId, id);
        if (t) out.set(id, t);
    }
    return out;
}

type LiveSeriesMap = Map<number, LiveSeries>;
