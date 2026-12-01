import {createHash} from 'node:crypto';

import {DomainError} from '@platform/shared/errors/domainError';

import {
    defaultBilledUnit,
    quantityMetric,
    tagsForQuantityMetric
} from './report/tariffQuantity.utils';
import {effectiveTariffTaxes} from './report/tariffTaxes.utils';

import type {
    BillQuoteAppliedTariff,
    BillQuoteBand,
    BillQuoteParams,
    BillQuoteWarning
} from '@contracts/bill';
import type {EnergyQueryParams} from '@contracts/energy';
import type {TariffSpec} from '@contracts/tariff';
import type {QuantityCoverageInterval} from '../../public/types/energy.reportPricing.types';
import type {
    CounterTotalsInput,
    QuoteTariffReader
} from '../types/energyBillingQuote.types';
import type {
    CounterBillTotals,
    CounterPricing
} from '../types/energyCounterTotal.types';
import type {EnergyQueryPricingBandUsage} from '../types/energyQueryPricing.types';
import type {TariffQuantityMetric} from '../types/energyTariffQuantity.types';

export const MAX_QUOTE_RANGE_MS = 10 * 366 * 24 * 60 * 60 * 1000;

const MAX_QUOTE_POINT_INTERVALS = 5_000_000;

export async function loadAppliedTariffs(
    repo: QuoteTariffReader,
    orgId: string,
    ids: readonly number[]
): Promise<Array<{spec: TariffSpec; public: BillQuoteAppliedTariff}>> {
    return Promise.all(
        ids.map(async (id) => {
            const spec = await repo.get(orgId, id);
            if (!spec) throw DomainError.notFound('tariff', String(id));
            return {
                spec,
                public: {
                    id,
                    name: spec.name,
                    effectiveFrom: spec.effectiveFrom ?? null,
                    effectiveTo: spec.effectiveTo ?? null,
                    sourceReference: spec.sourceReference ?? null,
                    snapshotHash: snapshotHash(spec)
                }
            };
        })
    );
}

export function assertQuoteWorkload(
    from: Date,
    to: Date,
    deviceCount: number,
    selectedChannelCount?: number
): void {
    const intervalCount = Math.ceil(
        (to.getTime() - from.getTime()) / (15 * 60 * 1000)
    );
    // Without a channel selector reserve three points per device so a quote cannot hog the worker
    const pointCount = Math.max(
        1,
        selectedChannelCount ?? Math.max(1, deviceCount) * 3
    );
    if (intervalCount * pointCount > MAX_QUOTE_POINT_INTERVALS) {
        throw new DomainError('ValidationFailed', {
            message:
                'This synchronous quote is too large for the selected scope and period. Narrow the scope or use an asynchronous utility report.',
            field: 'range'
        });
    }
}

export function minuteTotals(
    pricing: CounterPricing
): Omit<CounterBillTotals, 'counterEnergy' | 'holds'> {
    return {
        quantity: pricing.consumptionQuantity,
        pricedQuantity: pricing.coveredConsumptionQuantity,
        unpricedQuantity: pricing.unpricedConsumptionQuantity,
        usageCharge: pricing.energyCost,
        coveredUsageCharge: pricing.coveredEnergyCost,
        returnedQuantity: pricing.returnedQuantity,
        exportCredit: pricing.exportCredit
    };
}

export function isBilled(
    input: Pick<CounterTotalsInput, 'channelKeys' | 'scope'>,
    point: {device: number; channel: number | null}
): boolean {
    return (
        !input.channelKeys ||
        input.channelKeys.has(
            `${input.scope.idMap[point.device]}|${point.channel}`
        )
    );
}

/** Declared only when the tariff names every window; otherwise the weaker basis is reported */
export function bandBasisOf(
    tariff: TariffSpec | null
): 'declared' | 'price_rank' {
    const windows = (tariff?.seasons ?? []).flatMap((season) => season.windows);
    return windows.length > 0 && windows.every((window) => window.band)
        ? 'declared'
        : 'price_rank';
}

export function publicBand(band: EnergyQueryPricingBandUsage): BillQuoteBand {
    return {
        band: band.band,
        quantity: band.quantity,
        usageCharge: band.usageCharge,
        averagePrice: band.averagePrice
    };
}

export function devicesForSelector(
    params: BillQuoteParams
): string[] | undefined {
    if (params.scope) return undefined;
    if (params.devices) return params.devices;
    if (!params.channels) return undefined;
    return [...new Set(params.channels.map((point) => point.device))];
}

export function validateAndResolveChannels(
    params: BillQuoteParams,
    idMap: Readonly<Record<number, string>>
): Set<string> | null {
    if (!params.channels) return null;
    const inScope = new Set(Object.values(idMap));
    const keys = new Set<string>();
    for (const point of params.channels) {
        if (!inScope.has(point.device)) {
            throw new DomainError('PermissionDenied');
        }
        const key = `${point.device}|${point.channel}`;
        if (keys.has(key)) {
            throw DomainError.invalidParams(`Duplicate channel ${key}`);
        }
        keys.add(key);
    }
    return keys;
}

export function requiresSingleTariff(tariff: TariffSpec): boolean {
    return Boolean(
        requiresSingleServicePoint(tariff) ||
            effectiveTariffTaxes(tariff).length
    );
}

export function requiresSingleServicePoint(tariff: TariffSpec): boolean {
    return Boolean(
        tariff.standingCharge ||
            tariff.demandRate ||
            tariff.demand ||
            tariff.components?.length
    );
}

/** The quantity the meters record for a quote: gas reads m3 and converts per tariff. */
export function rawQuoteMetric(params: BillQuoteParams): TariffQuantityMetric {
    const rawMetric = quantityMetric(
        params.commodity,
        params.commodity === 'gas' && params.billedUnit !== 'm3'
            ? 'm3'
            : (params.billedUnit ?? defaultBilledUnit(params.commodity))
    );
    if (!rawMetric) {
        throw DomainError.invalidParams(
            `Unsupported ${params.commodity}/${params.billedUnit ?? defaultBilledUnit(params.commodity)} billing quantity.`
        );
    }
    return rawMetric;
}

/** The Energy.Query pricing request a quote prices its raw quantity with. */
export function quoteEnergyParams(
    params: BillQuoteParams,
    from: Date,
    to: Date,
    rawMetric: TariffQuantityMetric
): EnergyQueryParams {
    return {
        from: from.toISOString(),
        to: to.toISOString(),
        tags: tagsForQuantityMetric(rawMetric) as EnergyQueryParams['tags'],
        commodity: params.commodity,
        ...(params.commodity === 'electricity'
            ? {electricalSource: 'ac_mains' as const}
            : {}),
        pricing: {}
    };
}

/** The warning for a quote that prices only the recorded part of its period. */
export function partialCoverageWarning(
    quantityCoverage: QuantityCoverageInterval
): BillQuoteWarning {
    return {
        code: 'partial_data_coverage',
        message:
            `Recorded quantity covers ${quantityCoverage.coveredFrom.toISOString()} ` +
            `through ${quantityCoverage.coveredTo.toISOString()} of the requested ` +
            `${quantityCoverage.requestedFrom.toISOString()} through ` +
            `${quantityCoverage.requestedTo.toISOString()} period. This quote ` +
            'prices the covered interval; the rest is excluded, not treated ' +
            'as zero.'
    };
}

export function addWarning(
    warnings: BillQuoteWarning[],
    missing: Set<string>,
    code: string,
    message: string
): void {
    warnings.push({code, message});
    missing.add(code);
}

export function snapshotHash(tariff: TariffSpec): string {
    return createHash('sha256')
        .update(JSON.stringify(sortJson(tariff)))
        .digest('hex');
}

function sortJson(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(sortJson);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(
        Object.entries(value as Record<string, unknown>)
            .sort(([left], [right]) => left.localeCompare(right))
            .map(([key, item]) => [key, sortJson(item)])
    );
}
