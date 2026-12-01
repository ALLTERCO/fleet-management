import {parseDateRange} from '@platform/rpc/utils/validation';
import {DomainError} from '@platform/shared/errors/domainError';

import {MAX_QUOTE_RANGE_MS} from './energyBillingQuote.util';

import type {BillQuoteDemand, BillQuoteParams} from '@contracts/bill';
import type {TariffDemandChargeResult} from '../../public/types/energy.tariffCharges.types';
import type {CounterTotalsInput} from '../types/energyBillingQuote.types';
import type {CounterDirectionTotals} from '../types/energyCounterTotal.types';
import type {EmCounterEnergy} from '../types/energyEmCounterEnergy.types';
import type {EnergyPricingChannelWindow} from '../types/energyQueryPricing.types';

export function validateQuoteRequest(params: BillQuoteParams): {
    from: Date;
    to: Date;
} {
    if (params.scope && params.devices) {
        throw DomainError.invalidParams(
            'scope and devices are mutually exclusive'
        );
    }
    // A meter selection carries its own devices and channels; a second selector would conflict
    if (
        params.meterIds &&
        (params.scope || params.devices || params.channels)
    ) {
        throw DomainError.invalidParams(
            'meterIds is mutually exclusive with scope, devices and channels'
        );
    }
    const range = parseDateRange(params.from, params.to, MAX_QUOTE_RANGE_MS);
    if (params.channels && params.channels.length === 0) {
        throw DomainError.invalidParams('channels must not be empty');
    }
    return range;
}

export function directionTotals(
    input: CounterTotalsInput,
    part: {
        counters: readonly EmCounterEnergy[];
        minutes: ReadonlyArray<{
            device: number;
            channel: number | null;
            totalWh: number;
        }>;
        tolerancePct: number;
        windows: readonly EnergyPricingChannelWindow[];
    }
): CounterDirectionTotals | null {
    if (part.counters.length === 0) return null;
    const minuteWh = new Map<string, number>();
    for (const row of part.minutes) {
        const key = `${row.device}|${row.channel}`;
        minuteWh.set(key, (minuteWh.get(key) ?? 0) + row.totalWh);
    }
    return input.counterTotal.counterDirection({
        comparison: input.counterTotal.compareCounterWithMinutes({
            counters: part.counters,
            minuteWh,
            tolerancePct: part.tolerancePct
        }),
        windows: part.windows,
        storedUnitsPerBilledUnit: input.metric.storedUnitsPerBilledUnit,
        currency: input.pricing.currency,
        idMap: input.scope.idMap
    });
}

/** Determinant in wire shape; null without a structured demand contract, never an empty {} */
export function publicDemand(
    result: TariffDemandChargeResult | null
): BillQuoteDemand | null {
    if (!result) return null;
    return {
        unit: result.unit,
        apparentPowerMethod: result.apparentPowerMethod,
        intervalMinutes: result.intervalMinutes,
        chargePeriod: result.chargePeriod,
        complete: result.complete,
        reason: result.reason,
        periods: result.periods.map((period) => ({
            periodKey: period.periodKey,
            periodStart: period.periodStart.toISOString(),
            periodEnd: period.periodEnd.toISOString(),
            billingDays: period.billingDays,
            measuredPeak: period.measuredPeak,
            billedPeak: period.billedPeak,
            peakAt: period.peakAt?.toISOString() ?? null,
            ratchetApplied: period.ratchetApplied,
            charge: period.charge
        }))
    };
}
