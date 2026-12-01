// Demand charges stay in their metered unit; kVA is never converted to kW

import {
    APPARENT_POWER_METHOD,
    type TariffDemandSpec,
    type TariffDemandWindowSpec
} from '@contracts/tariff';
import {
    dayBitIndex,
    daysMaskSelects,
    isOvernightWindow,
    MINUTES_PER_DAY,
    priorDay,
    windowRanges
} from '@platform/rpc/utils/timeWindow';
import {
    dateInZone,
    hourInZone,
    weekdayInZone
} from '@platform/shared/services/localTimeInZone';
import {
    billingPeriodBounds,
    billingPeriodCalendarKey,
    billingPeriodDays,
    billingPeriodIndexAt
} from '@platform/shared/services/reportPeriod';

import {
    parseMinute,
    peak,
    round2,
    roundCurrency,
    seasonContains
} from '../../utils/energyTariffDemandCharges.util';

import type {
    TariffDemandChargeResult,
    TariffDemandDeviceSample,
    TariffDemandPeriodCharge,
    TariffDemandSample
} from '../../../public/types/energy.tariffCharges.types';
import type {
    EligibleParams,
    TariffHistoricalDemandPeak
} from '../../types/energyTariffDemandCharges.types';

export type {
    TariffDemandChargeResult,
    TariffDemandDeviceSample,
    TariffDemandPeriodCharge,
    TariffDemandSample
};

function windowContains(
    window: TariffDemandWindowSpec,
    at: Date,
    timezone: string
): boolean {
    const weekday = weekdayInZone(at, timezone);
    const minute = Math.round(hourInZone(at, timezone) * 60);
    const start = parseMinute(window.startTime);
    const end = parseMinute(window.endTime);
    // After-midnight time belongs to the window that began yesterday, so use that day's mask
    return windowRanges(start, end, MINUTES_PER_DAY).some((range) => {
        if (minute < range.from || minute >= range.to) return false;
        const owner = range.afterMidnight
            ? priorDay(dayBitIndex(weekday))
            : dayBitIndex(weekday);
        return daysMaskSelects(window.daysMask, owner);
    });
}

function monthDay(at: Date, timezone: string): string {
    const local = dateInZone(at, timezone);
    return `${String(local.month).padStart(2, '0')}-${String(local.day).padStart(2, '0')}`;
}

function dateKey(at: Date, timezone: string): string {
    const local = dateInZone(at, timezone);
    return `${local.year}-${String(local.month).padStart(2, '0')}-${String(local.day).padStart(2, '0')}`;
}

function eligible({
    demand,
    at,
    timezone,
    effectiveFrom,
    effectiveTo
}: EligibleParams): boolean {
    const localDate = dateKey(at, timezone);
    if (effectiveFrom && localDate < effectiveFrom) return false;
    if (effectiveTo && localDate > effectiveTo) return false;
    const local = dateInZone(at, timezone);
    const prior = new Date(
        Date.UTC(local.year, local.month - 1, local.day - 1)
    );
    const priorMd = `${String(prior.getUTCMonth() + 1).padStart(2, '0')}-${String(prior.getUTCDate()).padStart(2, '0')}`;
    const currentMd = monthDay(at, timezone);
    return demand.seasons.some((season) =>
        season.windows.some((window) => {
            const start = parseMinute(window.startTime);
            const end = parseMinute(window.endTime);
            const minute = Math.round(hourInZone(at, timezone) * 60);
            const ownerMd =
                isOvernightWindow(start, end) && minute < end
                    ? priorMd
                    : currentMd;
            return (
                seasonContains(season, ownerMd) &&
                windowContains(window, at, timezone)
            );
        })
    );
}

function completeDemandBlocks(
    samples: readonly TariffDemandSample[],
    intervalMinutes: 15 | 30,
    timezone: string
): TariffDemandSample[] {
    const sorted = [...samples].sort((a, b) => a.at.getTime() - b.at.getTime());
    const complete: TariffDemandSample[] = [];
    for (let index = 0; index < sorted.length; index += 1) {
        const first = sorted[index];
        const localMinute = Math.round(hourInZone(first.at, timezone) * 60);
        if (localMinute % intervalMinutes !== 0) continue;
        if (first.intervalMinutes === intervalMinutes) {
            complete.push(first);
            continue;
        }
        if (intervalMinutes === 30 && first.intervalMinutes === 15) {
            const second = sorted[index + 1];
            if (
                second?.intervalMinutes === 15 &&
                second.unit === first.unit &&
                second.at.getTime() - first.at.getTime() === 15 * 60_000
            ) {
                complete.push({
                    at: first.at,
                    value: (first.value + second.value) / 2,
                    unit: first.unit,
                    intervalMinutes: 30
                });
                index += 1;
            }
        }
    }
    return complete;
}

/** Monthly ratchets use prior peaks within the lookback, never a peak in another unit */
export function calculateTariffDemandCharges(input: {
    demand: TariffDemandSpec;
    effectiveFrom?: string | null;
    effectiveTo?: string | null;
    timezone: string;
    billingDay: number;
    samples: readonly TariffDemandSample[];
    chargeFrom?: Date;
    chargeTo?: Date;
    historicalPeaks?: readonly TariffHistoricalDemandPeak[];
    /** ISO 4217 minor-unit precision for monetary charge fields. */
    currencyFractionDigits?: number;
    /** Billing-period indexes proven to have every expected qualifying block. */
    completePeriodKeys?: readonly string[];
}): TariffDemandChargeResult {
    const {demand, timezone, billingDay} = input;
    const groups = new Map<string, TariffDemandSample[]>();
    const periodIndex = new Map<string, number>();
    const targetKeys = new Set<string>();
    for (const sample of input.samples) {
        if (
            sample.unit !== demand.unit ||
            !Number.isFinite(sample.value) ||
            sample.value < 0 ||
            !eligible({
                demand,
                at: sample.at,
                timezone,
                effectiveFrom: input.effectiveFrom,
                effectiveTo: input.effectiveTo
            })
        ) {
            continue;
        }
        const monthIndex = billingPeriodIndexAt(
            sample.at,
            timezone,
            billingDay
        );
        const key = String(monthIndex);
        const values = groups.get(key) ?? [];
        values.push(sample);
        groups.set(key, values);
        periodIndex.set(key, monthIndex);
        if (
            (!input.chargeFrom || sample.at >= input.chargeFrom) &&
            (!input.chargeTo || sample.at < input.chargeTo)
        ) {
            targetKeys.add(key);
        }
    }

    const measuredByPeriod = new Map(
        [...groups.entries()].map(([key, samples]) => [
            key,
            peak(
                completeDemandBlocks(samples, demand.intervalMinutes, timezone)
            )
        ])
    );
    const history = (input.historicalPeaks ?? []).filter(
        (peak) => peak.unit === demand.unit && Number.isFinite(peak.value)
    );
    let complete = true;
    let reason: string | null = null;
    const periods = [...groups.entries()]
        .filter(([key]) => targetKeys.size === 0 || targetKeys.has(key))
        .sort(([a], [b]) => a.localeCompare(b, undefined, {numeric: true}))
        .map(([periodKey]) => {
            const measured = measuredByPeriod.get(periodKey)!;
            const currentIndex = periodIndex.get(periodKey)!;
            let billedPeak = measured.value;
            if (demand.ratchetMonths > 0) {
                // ratchetMonths includes the current period, so a 12-month ratchet looks back 11
                const floor = currentIndex - (demand.ratchetMonths - 1);
                for (const [priorKey, priorPeak] of measuredByPeriod) {
                    const priorIndex = Number(priorKey);
                    if (priorIndex >= floor && priorIndex < currentIndex) {
                        billedPeak = Math.max(billedPeak, priorPeak.value);
                    }
                }
                for (const prior of history) {
                    const priorIndex = billingPeriodIndexAt(
                        prior.at,
                        timezone,
                        billingDay
                    );
                    if (priorIndex >= floor && priorIndex < currentIndex) {
                        billedPeak = Math.max(billedPeak, prior.value);
                    }
                }
                if (demand.ratchetMonths > 1) {
                    const known = new Set<number>(
                        (input.completePeriodKeys ?? []).map(Number)
                    );
                    for (const prior of history) {
                        known.add(
                            billingPeriodIndexAt(prior.at, timezone, billingDay)
                        );
                    }
                    for (let prior = floor; prior < currentIndex; prior += 1) {
                        if (!known.has(prior)) {
                            complete = false;
                            reason = `Demand charge unavailable: billing-period peak history is missing for ${billingPeriodCalendarKey(prior)}.`;
                        }
                    }
                }
            }
            const days = billingPeriodDays(currentIndex, billingDay);
            const bounds = billingPeriodBounds(
                currentIndex,
                billingDay,
                timezone
            );
            const rateUnits = demand.chargePeriod === 'day' ? days : 1;
            return {
                periodKey: billingPeriodCalendarKey(currentIndex),
                periodStart: bounds.from,
                periodEnd: bounds.to,
                billingDays: days,
                measuredPeak: round2(measured.value),
                billedPeak: round2(billedPeak),
                charge: roundCurrency(
                    billedPeak * demand.rate * rateUnits,
                    input.currencyFractionDigits ?? 2
                ),
                peakAt: measured.at,
                ratchetApplied: billedPeak > measured.value
            };
        });

    return {
        unit: demand.unit,
        apparentPowerMethod:
            demand.unit === 'kVA' ? APPARENT_POWER_METHOD : null,
        intervalMinutes: demand.intervalMinutes,
        chargePeriod: demand.chargePeriod,
        total: complete
            ? roundCurrency(
                  periods.reduce((sum, period) => sum + period.charge, 0),
                  input.currencyFractionDigits ?? 2
              )
            : 0,
        periods,
        complete,
        reason
    };
}

/** Proves full qualifying interval coverage for each represented billing period. */
export function completeTariffDemandPeriodKeys(input: {
    demand: TariffDemandSpec;
    effectiveFrom?: string | null;
    effectiveTo?: string | null;
    timezone: string;
    billingDay: number;
    samples: readonly TariffDemandSample[];
}): string[] {
    const completeBlocks = completeDemandBlocks(
        input.samples.filter((sample) => sample.unit === input.demand.unit),
        input.demand.intervalMinutes,
        input.timezone
    );
    const present = new Set(
        completeBlocks.map((sample) => sample.at.getTime())
    );
    const indexes = new Set(
        input.samples.map((sample) =>
            billingPeriodIndexAt(sample.at, input.timezone, input.billingDay)
        )
    );
    const result: string[] = [];
    for (const index of indexes) {
        const bounds = billingPeriodBounds(
            index,
            input.billingDay,
            input.timezone
        );
        let expected = 0;
        let found = 0;
        const stepMs = input.demand.intervalMinutes * 60_000;
        for (
            let ms = bounds.from.getTime();
            ms < bounds.to.getTime();
            ms += stepMs
        ) {
            const at = new Date(ms);
            if (
                eligible({
                    demand: input.demand,
                    at,
                    timezone: input.timezone,
                    effectiveFrom: input.effectiveFrom,
                    effectiveTo: input.effectiveTo
                })
            ) {
                expected += 1;
                if (present.has(ms)) found += 1;
            }
        }
        if (expected > 0 && found === expected) result.push(String(index));
    }
    return result;
}
