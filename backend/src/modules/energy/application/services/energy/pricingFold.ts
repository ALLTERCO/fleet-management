// Round each 15-minute amount once to 12 decimals, sum as integers: stored and live totals match

import {
    currencyFractionDigits,
    roundCurrencyAmount
} from '@contracts/_currency';
import {Injectable} from '@nestjs/common';
import {DomainError} from '@platform/shared/errors/domainError';

import {
    MAX_ROW_AMOUNT,
    SCALE_BIG,
    TOLERANCE
} from '../../utils/energyPricingFold.util';
import {tariffQuantityMetric} from '../../utils/report/tariffQuantity.utils';

import type {EnergyQueryPricingSummary} from '@contracts/energy';
import type {TariffSpec} from '@contracts/tariff';
import type {BucketPricing} from '../../../public/types/energy.reportTariffPoints.types';
import type {
    FallbackTariff,
    PricingFoldContext,
    PricingGroup,
    PricingGroupTariffs
} from '../../types/energyPricingFold.types';

const SCALE = 1e12;

interface FoldTotals {
    consumption: bigint;
    returned: bigint;
    unpriced: bigint;
    unpricedReturned: bigint;
    covered: bigint;
    coveredRows: number;
    cost: bigint;
    dayCost: bigint;
    nightCost: bigint;
    estimated: bigint;
    exportCredit: bigint;
    currencies: Set<string>;
    exportCurrencies: Set<string>;
    billedUnits: Set<string>;
    exportBilledUnits: Set<string>;
    tariffIds: Set<number>;
    exportTariffIds: Set<number>;
    sources: Set<string>;
    exportSources: Set<string>;
}
/** What PricingFold offers its takers. */
interface PricingFoldContract
    extends Pick<
        PricingFold,
        | 'scaled'
        | 'unscaled'
        | 'money'
        | 'exactMoney'
        | 'exactNetMoney'
        | 'quantity'
        | 'emptyPricingGroup'
        | 'addPricedRow'
        | 'foldPricingGroups'
    > {}

@Injectable()
export class PricingFold implements PricingFoldContract {
    /** Rule R: one 15-minute amount, rounded half away from zero to 12 decimals. */
    public scaled(value: number): bigint {
        if (!Number.isFinite(value) || Math.abs(value) > MAX_ROW_AMOUNT) {
            throw new DomainError('ValidationFailed', {
                message: `A 15-minute energy or money amount (${value}) is outside the exact range of ${MAX_ROW_AMOUNT}.`,
                field: 'energy'
            });
        }
        const abs = Math.abs(value);
        const whole = Math.trunc(abs);
        const units =
            BigInt(whole) * SCALE_BIG +
            BigInt(Math.round((abs - whole) * SCALE));
        return value < 0 ? -units : units;
    }

    /** The number an exact integer sum stands for. */
    public unscaled(value: bigint): number {
        return Number(value / SCALE_BIG) + Number(value % SCALE_BIG) / SCALE;
    }

    public money(value: number, currency: string | null | undefined) {
        return roundCurrencyAmount(value, currency);
    }

    /** An exact rule-R sum in the currency's minor units, half away from zero. */
    private minorUnits(value: bigint, currency: string | null | undefined) {
        const step = 10n ** BigInt(12 - currencyFractionDigits(currency));
        const units = ((value < 0n ? -value : value) + step / 2n) / step;
        return {units: value < 0n ? -units : units, step};
    }

    /** Money from an exact sum: a float detour would round 1.005 down to 1.00. */
    public exactMoney(
        value: bigint,
        currency: string | null | undefined
    ): number {
        return (
            Number(this.minorUnits(value, currency).units) /
            10 ** currencyFractionDigits(currency)
        );
    }

    /** Exact cost less a credit rounded first in its own currency, as a bill shows them. */
    public exactNetMoney(
        cost: bigint,
        credit: bigint,
        currency: string | null | undefined,
        creditCurrency: string | null | undefined = currency
    ): number {
        const rounded = this.minorUnits(credit, creditCurrency);
        return this.exactMoney(cost - rounded.units * rounded.step, currency);
    }

    public quantity(value: number): number {
        return +value.toFixed(12);
    }

    public emptyPricingGroup(tariffs: PricingGroupTariffs): PricingGroup {
        return {
            ...tariffs,
            rows: 0,
            returnedRows: 0,
            estimatedRows: 0,
            consumption: 0n,
            returned: 0n,
            cost: 0n,
            dayCost: 0n,
            nightCost: 0n,
            estimated: 0n,
            exportCredit: 0n
        };
    }

    /** One priced 15-minute row into its group. Prices are null for an unpriced direction. */
    public addPricedRow(
        group: PricingGroup,
        row: {
            consumed: number;
            returned: number;
            hasReturned: boolean;
            importPricing: BucketPricing | null;
            exportPrice: number | null;
        }
    ): void {
        const consumed = this.scaled(row.consumed);
        group.rows += 1;
        group.consumption += consumed;
        if (row.hasReturned) {
            group.returnedRows += 1;
            group.returned += this.scaled(row.returned);
            if (row.exportPrice !== null) {
                group.exportCredit += this.scaled(
                    row.returned * row.exportPrice
                );
            }
        }
        const pricing = row.importPricing;
        if (!pricing) return;
        const cost = this.scaled(row.consumed * pricing.price);
        group.cost += cost;
        if (pricing.isDay) group.dayCost += cost;
        else group.nightCost += cost;
        if (pricing.estimated) {
            group.estimatedRows += 1;
            group.estimated += consumed;
        }
    }

    public foldPricingGroups(
        groups: Iterable<PricingGroup>,
        ctx: PricingFoldContext
    ): EnergyQueryPricingSummary {
        const t = this.sumGroups(groups);
        this.assertOneCurrencyAndUnit(t);
        if (ctx.gasConversions.size > 0 && t.unpriced > TOLERANCE) {
            throw new DomainError('ValidationFailed', {
                message:
                    'Converted gas pricing has uncovered meter rows whose billed quantity cannot be inferred. Split the query or complete tariff assignments.',
                field: 'pricing'
            });
        }
        const hasUnpriced = t.unpriced > TOLERANCE;
        const configured =
            ctx.fallback.tariff !== null ||
            ctx.importAssigned ||
            t.coveredRows > 0;
        const status: EnergyQueryPricingSummary['status'] = hasUnpriced
            ? t.covered > 0n
                ? 'partial'
                : 'unconfigured'
            : configured
              ? 'priced'
              : 'unconfigured';
        const currency =
            t.currencies.values().next().value ?? ctx.fallback.tariff?.currency;
        const exportCurrency = t.exportCurrencies.values().next().value;
        if (currency && exportCurrency && currency !== exportCurrency) {
            throw new DomainError('ValidationFailed', {
                message:
                    `Import pricing uses ${currency} while export pricing uses ${exportCurrency}. ` +
                    'Fleet does not calculate a net value across currencies.',
                field: 'pricing.exportTariffId'
            });
        }
        const exportConfigured =
            ctx.explicitExportTariff !== null || ctx.exportAssigned;
        const authoritativeExport =
            exportConfigured && t.unpricedReturned <= TOLERANCE;
        const authoritativeNet =
            status === 'priced' &&
            (t.returned <= TOLERANCE || authoritativeExport);
        const creditCurrency =
            exportCurrency ?? ctx.explicitExportTariff?.currency;
        const roundedExportCredit = authoritativeExport
            ? this.exactMoney(t.exportCredit, creditCurrency)
            : null;
        const billedUnit =
            t.billedUnits.values().next().value ??
            t.exportBilledUnits.values().next().value ??
            ctx.quantityMetric.billedUnit;
        const consumption = this.quantity(this.unscaled(t.consumption));
        const returned = this.quantity(this.unscaled(t.returned));
        const covered = this.quantity(this.unscaled(t.covered));
        const unpriced = this.quantity(this.unscaled(t.unpriced));
        const estimated = this.quantity(this.unscaled(t.estimated));
        return {
            status,
            currency: currency ?? null,
            energyCost:
                status === 'priced' ? this.exactMoney(t.cost, currency) : null,
            coveredEnergyCost: this.exactMoney(t.cost, currency),
            consumptionQuantity: consumption,
            returnedQuantity: returned,
            coveredConsumptionQuantity: covered,
            unpricedConsumptionQuantity: unpriced,
            estimatedQuantity: estimated,
            consumptionKWh: consumption,
            returnedKWh: returned,
            coveredConsumptionKWh: covered,
            unpricedConsumptionKWh: unpriced,
            dayEnergyCost: this.exactMoney(t.dayCost, currency),
            nightEnergyCost: this.exactMoney(t.nightCost, currency),
            estimatedKWh: estimated,
            source: this.pricingSource(
                t.sources,
                ctx.fallback,
                t.coveredRows > 0
            ),
            assignmentSources: [...t.sources].sort(),
            tariffIds: [...t.tariffIds].sort((a, b) => a - b),
            exportCurrency:
                exportCurrency ?? ctx.explicitExportTariff?.currency ?? null,
            exportCredit: roundedExportCredit,
            netEnergyCost: authoritativeNet
                ? this.exactNetMoney(
                      t.cost,
                      roundedExportCredit === null ? 0n : t.exportCredit,
                      currency,
                      creditCurrency
                  )
                : null,
            exportTariffId:
                ctx.explicitExportTariff?.id ??
                (t.exportTariffIds.size === 1
                    ? (t.exportTariffIds.values().next().value ?? null)
                    : null),
            exportTariffIds: [...t.exportTariffIds].sort((a, b) => a - b),
            exportSource: ctx.explicitExportTariff
                ? 'explicit'
                : ctx.exportAssigned
                  ? 'assignments'
                  : 'none',
            exportAssignmentSources: [...t.exportSources].sort(),
            billedUnit,
            ...(ctx.gasConversions.size
                ? {gasConversions: [...ctx.gasConversions.values()]}
                : {})
        };
    }

    private sumGroups(groups: Iterable<PricingGroup>): FoldTotals {
        const t: FoldTotals = {
            consumption: 0n,
            returned: 0n,
            unpriced: 0n,
            unpricedReturned: 0n,
            covered: 0n,
            coveredRows: 0,
            cost: 0n,
            dayCost: 0n,
            nightCost: 0n,
            estimated: 0n,
            exportCredit: 0n,
            currencies: new Set(),
            exportCurrencies: new Set(),
            billedUnits: new Set(),
            exportBilledUnits: new Set(),
            tariffIds: new Set(),
            exportTariffIds: new Set(),
            sources: new Set(),
            exportSources: new Set()
        };
        for (const g of groups) {
            t.consumption += g.consumption;
            t.returned += g.returned;
            if (g.importTariff) {
                t.covered += g.consumption;
                t.cost += g.cost;
                t.dayCost += g.dayCost;
                t.nightCost += g.nightCost;
                t.estimated += g.estimated;
                if (g.rows > 0) {
                    t.coveredRows += g.rows;
                    t.currencies.add(g.importTariff.currency);
                    t.billedUnits.add(this.billedUnitOf(g.importTariff));
                    t.sources.add(g.importSource);
                    if (typeof g.importTariff.id === 'number') {
                        t.tariffIds.add(g.importTariff.id);
                    }
                }
            } else {
                t.unpriced += g.consumption;
            }
            if (g.exportTariff) {
                t.exportCredit += g.exportCredit;
                if (g.returnedRows > 0) {
                    t.exportCurrencies.add(g.exportTariff.currency);
                    t.exportBilledUnits.add(this.billedUnitOf(g.exportTariff));
                    t.exportSources.add(g.exportSource);
                    if (typeof g.exportTariff.id === 'number') {
                        t.exportTariffIds.add(g.exportTariff.id);
                    }
                }
            } else {
                t.unpricedReturned += g.returned;
            }
        }
        return t;
    }

    private billedUnitOf(tariff: TariffSpec): string {
        const metric = tariffQuantityMetric(tariff);
        if (!metric) {
            throw new DomainError('ValidationFailed', {
                message: `Tariff ${tariff.id ?? '(unsaved)'} has an unsupported commodity/billed-unit pair.`,
                field: 'pricing.tariffId'
            });
        }
        return metric.billedUnit;
    }

    private assertOneCurrencyAndUnit(t: FoldTotals): void {
        if (t.currencies.size > 1) {
            throw new DomainError('ValidationFailed', {
                message:
                    `Pricing covers this scope with multiple currencies (${[...t.currencies].sort().join(', ')}). ` +
                    'Split the query by tariff currency; Fleet does not invent an exchange rate.',
                field: 'pricing'
            });
        }
        if (t.exportCurrencies.size > 1) {
            throw new DomainError('ValidationFailed', {
                message:
                    `Export pricing covers this scope with multiple currencies (${[...t.exportCurrencies].sort().join(', ')}). ` +
                    'Split the query by tariff currency; Fleet does not invent an exchange rate.',
                field: 'pricing'
            });
        }
        if (t.billedUnits.size > 1) {
            throw new DomainError('ValidationFailed', {
                message: `Pricing covers this scope with multiple billed units (${[...t.billedUnits].sort().join(', ')}). Split the query by billed unit.`,
                field: 'pricing'
            });
        }
        if (t.exportBilledUnits.size > 1) {
            throw new DomainError('ValidationFailed', {
                message: `Export pricing covers this scope with multiple billed units (${[...t.exportBilledUnits].sort().join(', ')}). Split the query by billed unit.`,
                field: 'pricing.exportTariffId'
            });
        }
        const importUnit = t.billedUnits.values().next().value;
        const exportUnit = t.exportBilledUnits.values().next().value;
        if (importUnit && exportUnit && importUnit !== exportUnit) {
            throw new DomainError('ValidationFailed', {
                message:
                    `Import pricing uses billed unit ${importUnit} while export pricing uses ${exportUnit}. ` +
                    'Split the query by billed unit; returned quantities cannot be relabeled.',
                field: 'pricing.exportTariffId'
            });
        }
    }

    private pricingSource(
        sources: ReadonlySet<string>,
        fallback: FallbackTariff,
        hasCoveredRows: boolean
    ): EnergyQueryPricingSummary['source'] {
        const assignmentUsed = [...sources].some((source) =>
            source.endsWith('-assignment')
        );
        const fallbackUsed =
            sources.has('fallback') || (!hasCoveredRows && !!fallback.tariff);
        if (assignmentUsed && fallbackUsed) return 'mixed';
        if (assignmentUsed) return 'assignments';
        if (fallbackUsed)
            return fallback.source === 'none' ? 'none' : fallback.source;
        return 'none';
    }
}
