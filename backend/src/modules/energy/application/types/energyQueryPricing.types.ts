import type {BillQuoteSeriesBucket} from '@contracts/bill';
import type {
    EnergyQueryParams,
    EnergyQueryPricingSummary
} from '@contracts/energy';
import type {
    TariffBand,
    TariffResolutionPoint,
    TariffSpec
} from '@contracts/tariff';
import type {EnergyQuerySteps} from '@platform/observability/services/energyQueryMetrics';
import type {GasConversionRepository} from '../../adapters/repositories/gasConversionRepository';
import type {QuantityCoverageInterval} from '../../public/types/energy.reportPricing.types';
import type {
    LivePriceReader,
    PerPointPricingPlan,
    TariffReader
} from '../../public/types/energy.reportTariffPoints.types';
import type {FallbackTariff} from './energyPricingFold.types';
import type {Energy15minByChannelRow} from './energyRepository.types';
import type {TariffQuantityMetric} from './energyTariffQuantity.types';

export interface EnergyPricingSender {
    getOrganizationId(): string | undefined;
    hasCrudPermission?(component: 'reports', operation: 'read'): boolean;
}

export interface EnergyQueryPricingDeps {
    tariffRepo?: TariffReader;
    liveRepo?: LivePriceReader;
    gasRepo?: Pick<GasConversionRepository, 'resolveCalorificValues'> &
        Partial<Pick<GasConversionRepository, 'listProfiles'>> &
        Pick<GasConversionRepository, 'resolveProfile'>;
    /** Internal bill-quote seam. Public Energy.Query always keeps its 30-day cap. */
    allowLongRange?: boolean;
    /** Rows already read for this scope, window, pricingReadTags and axes; skips the read. */
    measuredRows?: readonly Energy15minByChannelRow[];
    /** The calling query's step times; without it this call records its own. */
    steps?: EnergyQuerySteps;
    /** Bill.Quote may expose explained leading gaps. */
    allowPartialQuantityCoverage?: boolean;
    /** Internal billing seam: a meter resumed mid-period is priced for the covered part */
    clampPartialQuantityCoverage?: boolean;
    captureQuantityCoverage?: (coverage: QuantityCoverageInterval) => void;
    /** Internal, already-authorized point narrowing for channel-scoped quotes. */
    includePoint?: (deviceExternalId: string, channel: number) => boolean;
    /** Internal billing seam: idle meters write no rollup bucket; Bill.Quote adds proven zeros */
    readMeteredZeroRows?: (
        metric: TariffQuantityMetric
    ) => Promise<readonly Energy15minByChannelRow[]>;
    /** Internal billing seam: Bill.Quote gets per-device usage without re-running the aggregate */
    captureDeviceUsage?: (
        items: readonly EnergyQueryPricingDeviceUsage[]
    ) => void;
    /** Internal billing seam: per-bucket usage from the cost engine; never alters the charge */
    seriesBucket?: BillQuoteSeriesBucket;
    captureBucketUsage?: (
        items: readonly EnergyQueryPricingBucketUsage[]
    ) => void;
    /** Internal billing seam: energy and money per time-of-use band; only priced bands appear */
    captureBandUsage?: (items: readonly EnergyQueryPricingBandUsage[]) => void;
    /** Internal billing seam: priced quantity per channel and price window */
    captureChannelWindows?: (
        items: readonly EnergyPricingChannelWindow[]
    ) => void;
    /** Internal PV seam: on-site generation meters in scope; never billed, only size avoided im */
    generationPoints?: readonly EnergyPricingPoint[];
    captureAvoidedImportCost?: (
        result: EnergyQueryPricingAvoidedImportCost
    ) => void;
}

export interface EnergyPricingPoint {
    device: string;
    channel: number;
}

/** Quantity one channel had at one rate, in the billed unit; price null for unpriced quantity. */
export interface EnergyPricingChannelWindow {
    /** Internal device id. */
    device: number;
    channel: number;
    direction: 'import' | 'export';
    price: number | null;
    band: TariffBand | null;
    quantity: number;
}

/** Shared shape of an attributable usage slice — one device, or one bucket. */
export interface EnergyQueryPricingUsage {
    status: EnergyQueryPricingSummary['status'];
    currency: string | null;
    billedUnit: string;
    quantity: number;
    pricedQuantity: number;
    unpricedQuantity: number;
    returnedQuantity: number;
    usageCharge: number | null;
    coveredUsageCharge: number;
    exportCredit: number | null;
    netUsageCharge: number | null;
    estimatedQuantity: number;
    tariffIds: number[];
    exportTariffIds: number[];
    assignmentSources: string[];
    exportAssignmentSources: string[];
    warnings: Array<{code: string; message: string}>;
    missingConfigurationReasons: string[];
}

export interface EnergyQueryPricingBucketUsage extends EnergyQueryPricingUsage {
    bucketStart: string;
    bucketEnd: string;
}

/** Measured usage priced inside one named time-of-use band. */
export interface EnergyQueryPricingBandUsage {
    band: TariffBand;
    quantity: number;
    usageCharge: number;
    /** Money over quantity. Null when the band measured nothing to divide by. */
    averagePrice: number | null;
}

/** Never a billed amount. See BillQuoteAvoidedImportCost for the contract. */
export interface EnergyQueryPricingAvoidedImportCost {
    status: 'estimated' | 'unavailable';
    currency: string | null;
    billedUnit: string;
    generationQuantity: number | null;
    exportedQuantity: number | null;
    selfConsumedQuantity: number | null;
    avoidedCost: number | null;
    tariffIds: number[];
    warnings: Array<{code: string; message: string}>;
    missingConfigurationReasons: string[];
}

export interface EnergyQueryPricingDeviceUsage extends EnergyQueryPricingUsage {
    device: string;
}

export interface EnergyPricingScope {
    internalIds: readonly number[];
    idMap: Readonly<Record<number, string>>;
}

/** What every pricing pass of one request shares. */
export interface PricingSetup {
    params: EnergyQueryParams;
    orgId: string;
    quantityMetric: TariffQuantityMetric;
    tariffRepo: TariffReader;
    fallback: FallbackTariff;
    explicitExportTariff: TariffSpec | null;
    from: Date;
    to: Date;
    scope: EnergyPricingScope;
    /** Internal id to external id, for the scope's devices. */
    deviceMap: Map<number, string>;
    liveRepo: LivePriceReader | undefined;
}

/** A device channel the pricing plans resolve a tariff for. */
export type PricingPoint = TariffResolutionPoint & {channel: number};

/** The import and export plans one pass prices with. */
export interface PricingPlans {
    plan: PerPointPricingPlan;
    exportPlan: PerPointPricingPlan;
    points: PricingPoint[];
}
