import {type TariffSpec} from '@contracts/tariff';
import RpcError from '@platform/rpc/types/RpcError';
import {DomainError} from '@platform/shared/errors/domainError';

import {
    quantityMetricForTags,
    tagsForQuantityMetric,
    tariffQuantityMetric
} from './report/tariffQuantity.utils';

import type {EnergyQueryParams} from '@contracts/energy';
import type {
    Energy15minCostRow,
    FleetJoinScope
} from '../../public/types/energy.reportPricing.types';
import type {
    BucketPricing,
    PerPointPricingPlan,
    PerPointTariffResolution,
    TariffReader
} from '../../public/types/energy.reportTariffPoints.types';
import type {
    FallbackTariff,
    PricingFoldContext
} from '../types/energyPricingFold.types';
import type {
    EnergyPricingChannelWindow,
    EnergyPricingScope,
    EnergyQueryPricingAvoidedImportCost,
    PricingPlans,
    PricingPoint,
    PricingSetup
} from '../types/energyQueryPricing.types';
import type {
    BuiltPricing,
    GasLookupCache,
    PricingGroupKey,
    PricingRepo,
    UsageAccumulator
} from '../types/energyQueryPricingEnergy.types';

export function pricingJoinScope(
    repo: PricingRepo,
    scope: EnergyPricingScope
): FleetJoinScope {
    return {
        internalIds: scope.internalIds,
        readJoinDates: (ids: readonly number[]) =>
            repo.resolveDeviceJoinDates(ids)
    };
}

/** One import point per device and channel with an external id. */
export function pricingPoints(
    setup: PricingSetup,
    keys: Iterable<{device: number; channel: number}>
): PricingPoint[] {
    const points = new Map<string, PricingPoint>();
    for (const key of keys) {
        const deviceExternalId = setup.deviceMap.get(key.device) ?? '';
        if (deviceExternalId === '') continue;
        points.set(`${deviceExternalId}|${key.channel}`, {
            deviceExternalId,
            channel: key.channel,
            commodity: setup.quantityMetric.commodity,
            direction: 'import'
        });
    }
    return [...points.values()];
}

export const BY_TARIFFS: PricingGroupKey = (_row, t) =>
    `${t.importTariff?.id ?? '-'}|${t.importSource}|${t.exportTariff?.id ?? '-'}|${t.exportSource}`;

export function pricingFoldContext(
    setup: PricingSetup,
    plans: PricingPlans,
    built: Pick<BuiltPricing, 'gasConversions'>
): PricingFoldContext {
    return {
        fallback: setup.fallback,
        explicitExportTariff: setup.explicitExportTariff,
        importAssigned: plans.plan.hasAssignments,
        exportAssigned: plans.exportPlan.hasAssignments,
        quantityMetric: setup.quantityMetric,
        gasConversions: built.gasConversions
    };
}

/** The tags the pricing read asks for. */
export function pricingReadTags(params: EnergyQueryParams): string[] {
    return tagsForQuantityMetric(pricingQuantityMetric(params));
}

export function pricingQuantityMetric(params: EnergyQueryParams) {
    const metric =
        params.commodity === undefined
            ? null
            : quantityMetricForTags(params.commodity, params.tags);
    if (!metric) {
        throw DomainError.invalidParams(
            'pricing requires one supported commodity quantity tag'
        );
    }
    return metric;
}

/** Adds one row's priced export credit to every tally that counts the row. */
export function tallyExportCredit(
    tallies: readonly UsageAccumulator[],
    exported: {
        tariff: TariffSpec;
        source: PerPointTariffResolution['source'];
        credit: bigint;
    }
): void {
    for (const tally of tallies) {
        tally.exportConfigured = true;
        tally.exportCredit += exported.credit;
        tally.exportCurrencies.add(exported.tariff.currency);
        tally.exportAssignmentSources.add(exported.source);
        if (typeof exported.tariff.id === 'number') {
            tally.exportTariffIds.add(exported.tariff.id);
        }
    }
}

export function invalidTariffQuantity(tariff: TariffSpec): DomainError {
    return new DomainError('ValidationFailed', {
        message: `Tariff ${tariff.id ?? '(unsaved)'} has an unsupported commodity/billed-unit pair.`,
        field: 'pricing.tariffId'
    });
}

export function assertMatchingImportExportUnits(
    importTariff: TariffSpec,
    exportTariff: TariffSpec
): void {
    const importMetric = tariffQuantityMetric(importTariff);
    const exportMetric = tariffQuantityMetric(exportTariff);
    if (!importMetric || !exportMetric) return;
    if (importMetric.billedUnit === exportMetric.billedUnit) return;
    throw new DomainError('ValidationFailed', {
        message:
            `Import pricing uses billed unit ${importMetric.billedUnit} while export pricing uses ${exportMetric.billedUnit}. ` +
            'Split the query by billed unit; returned quantities cannot be relabeled.',
        field: 'pricing.exportTariffId'
    });
}

export function newGasLookupCache(): GasLookupCache {
    return {
        profileLists: new Map(),
        profiles: new Map(),
        calorificValues: new Map()
    };
}

export function cached<K, V>(
    cache: Map<K, Promise<V>> | undefined,
    key: K,
    load: () => Promise<V>
): Promise<V> {
    if (!cache) return load();
    let hit = cache.get(key);
    if (!hit) {
        hit = load();
        cache.set(key, hit);
    }
    return hit;
}

export async function resolveFallbackTariff(
    params: EnergyQueryParams,
    orgId: string,
    tariffRepo: TariffReader
): Promise<FallbackTariff> {
    const explicitId = params.pricing?.tariffId;
    if (explicitId) {
        return {
            tariff: await requiredTariff(tariffRepo, orgId, explicitId),
            source: 'explicit'
        };
    }
    return {tariff: null, source: 'none'};
}

export async function requiredTariff(
    repo: TariffReader,
    orgId: string,
    tariffId: number
): Promise<TariffSpec> {
    const tariff = await repo.get(orgId, tariffId);
    if (!tariff) throw DomainError.notFound('tariff', String(tariffId));
    return tariff;
}

export function assertCurrency(tariff: TariffSpec): void {
    if (!/^[A-Z]{3}$/.test(tariff.currency)) {
        throw new DomainError('ValidationFailed', {
            message: `Tariff ${tariff.id ?? '(unsaved)'} has invalid currency '${tariff.currency}'. Use a three-letter uppercase currency code.`,
            field: 'pricing.currency'
        });
    }
}

export function assertMeterRows(
    rows: ReadonlyArray<{consumptionUnits: number; returnedUnits: number}>
): void {
    for (const row of rows) {
        if (
            !Number.isFinite(row.consumptionUnits) ||
            !Number.isFinite(row.returnedUnits) ||
            row.consumptionUnits < 0 ||
            row.returnedUnits < 0
        ) {
            throw new DomainError('ValidationFailed', {
                message:
                    'Energy pricing received an invalid cumulative-energy delta; consumption and returned energy must be finite and non-negative.',
                field: 'energy'
            });
        }
    }
}

export function unavailableAvoidedImportCost(
    billedUnit: string,
    currency: string | null,
    reasons: ReadonlyArray<{code: string; message: string}>
): EnergyQueryPricingAvoidedImportCost {
    return {
        status: 'unavailable',
        currency,
        billedUnit,
        generationQuantity: null,
        exportedQuantity: null,
        selfConsumedQuantity: null,
        avoidedCost: null,
        tariffIds: [],
        warnings: [...reasons],
        missingConfigurationReasons: reasons.map((reason) => reason.code)
    };
}

/** A refusal raised while pricing: a DomainError, or an RpcError from a site or a repository not moved yet. */
export function isRefusal(error: unknown): error is {code: number} {
    return error instanceof DomainError || error instanceof RpcError;
}

/** Unpriceable interval makes this estimate unknown rather than failing the quote */
export function resolveCounterfactualPrice(
    plan: PerPointPricingPlan,
    row: Energy15minCostRow
): {tariff: TariffSpec; pricing: BucketPricing} | null {
    try {
        const resolved = plan.resolve(row);
        if (!resolved.tariff || !resolved.pricing) return null;
        return {tariff: resolved.tariff, pricing: resolved.pricing};
    } catch (error) {
        if (isRefusal(error)) return null;
        throw error;
    }
}

export function addChannelWindow(
    windows: Map<string, EnergyPricingChannelWindow>,
    item: EnergyPricingChannelWindow
): void {
    const key = `${item.device}|${item.channel}|${item.direction}|${item.price}|${item.band ?? ''}`;
    const seen = windows.get(key);
    if (seen) seen.quantity += item.quantity;
    else windows.set(key, {...item});
}
