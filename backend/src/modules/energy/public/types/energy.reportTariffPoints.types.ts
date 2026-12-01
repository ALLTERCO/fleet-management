// Shapes for the per-point pricing plan: the request, tariff readers and the plan
import type {
    TariffBand,
    TariffResolutionPoint,
    TariffResolvedAssignment,
    TariffSpec
} from '@contracts/tariff';
import type {TariffQuantityMetric} from '../../application/types/energyTariffQuantity.types';
import type {Energy15minCostRow} from './energy.reportPricing.types';

/** The price one 15-minute bucket pays. */
export interface BucketPricing {
    // per kWh; may be negative on live tariffs
    price: number;
    // day/peak vs night/off-peak
    isDay: boolean;
    /** Named time-of-use band; null when the tariff has no clock structure (block, live) */
    band?: TariffBand | null;
    estimated?: boolean; // price filled from a feed gap (VEE), not a real read
}

export interface LivePricePoint {
    ts: string;
    price: number;
}

/** Reads tariff assignments and tariffs; tests inject stubs. */
export interface TariffReader {
    resolveAssignments(
        org: string,
        points: readonly TariffResolutionPoint[]
    ): Promise<TariffResolvedAssignment[]>;
    get(org: string, id: number): Promise<TariffSpec | null>;
}

/** Reads a live tariff's prices; tests inject stubs. */
export interface LivePriceReader {
    getPrices(
        tariffId: number,
        from: Date,
        to: Date
    ): Promise<LivePricePoint[]>;
}

export type PerPointTariffSource =
    | 'channel-assignment'
    | 'device-assignment'
    | 'location-assignment'
    | 'organization-assignment'
    | 'fallback'
    | 'unconfigured';

export interface PointTariffSelection {
    tariff: TariffSpec | null;
    source: PerPointTariffSource;
}

export interface PerPointTariffResolution {
    tariff: TariffSpec | null;
    pricing: BucketPricing | null;
    source: PerPointTariffSource;
}

export interface PerPointPricingPlan {
    /** True when at least one device/channel assignment applies to this scope. */
    hasAssignments: boolean;
    resolve(row: Energy15minCostRow): PerPointTariffResolution;
    /** The tariff a point resolves to and why, without pricing a bucket. */
    select(device: number, channel: number): PointTariffSelection;
}

/** Day/night boundary for live-tariff buckets. */
interface PricingRateContext {
    tariffMode: 'single' | 'day_night' | 'tou';
    tariff: number;
    dayRate: number;
    nightRate: number;
    /** Day window hours, half-open [start, end), in `timezone`. */
    dayStartHour: number;
    dayEndHour: number;
    /** IANA zone the day window is expressed in; null = UTC. */
    timezone?: string | null;
}

/** What a per-point pricing plan is built from. */
export interface PerPointPricingRequest {
    orgId: string;
    // internal id -> external (shelly) id
    deviceMap: Map<number, string>;
    // dashboard/explicit tariff, the fallback
    defaultTariff: TariffSpec | null;
    from: Date;
    to: Date;
    rate: PricingRateContext;
    tariffRepo?: TariffReader;
    liveRepo?: LivePriceReader;
    /** Fail when an assignment points at a tariff that does not exist */
    strictAssignments?: boolean;
    /** Export pricing supplies a separate tariff and must not reuse import assignments. */
    includeAssignments?: boolean;
    /** Exact device/channel points present in the energy rows. */
    points?: readonly TariffResolutionPoint[];
    /** The 15-minute rows this plan will price (block tariffs need them all). */
    rows?: readonly Energy15minCostRow[];
    /** The commodity/unit of every row in this pricing pass. */
    quantityMetric?: TariffQuantityMetric;
    /** Reads rows earlier than `from`, for block tariffs starting mid-period. */
    loadHistory?: (
        from: Date,
        to: Date
    ) => Promise<readonly Energy15minCostRow[]>;
}
