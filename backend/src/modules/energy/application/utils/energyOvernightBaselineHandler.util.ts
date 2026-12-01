import {BASELINE_POWER_TAG} from '@contracts/_baselineTags';
import {type EnergyOvernightBaselineResponse} from '@contracts/energy';
import {
    MINUTES_PER_DAY,
    parseTimeOfDay,
    windowRanges,
    windowSpan
} from '@platform/rpc/utils/timeWindow';
import {DomainError} from '@platform/shared/errors/domainError';

import {
    DEVICE_POWER_DOMAIN,
    DEVICE_POWER_TAG_PAIRS
} from './energy/devicePower.utils';

import type {BaselineRow} from '../types/energyBaselineHandler.types';
import type {
    MeterVerdict,
    NightWindow
} from '../types/energyOvernightBaselineHandlerEnergy.types';
import type {
    DevicePowerAvgRow,
    MeasurementPointHistoryRow
} from '../types/energyRepository.types';

const HOURS_PER_DAY = 24;

const DAYS_PER_WEEK = 7;

export const WATTS_PER_KW = 1000;

// The active-power pair the device-power ladder and the baseline both read.
export const POWER_PHASE_TAG = BASELINE_POWER_TAG;

export const POWER_TOTAL_TAG = DEVICE_POWER_TAG_PAIRS[POWER_PHASE_TAG];

export function minutesOrThrow(value: string, field: string): number {
    const minutes = parseTimeOfDay(value);
    if (minutes === null || minutes >= MINUTES_PER_DAY) {
        throw DomainError.invalidParams(`${field} must be a local HH:MM time`);
    }
    return minutes;
}

// An hour counts when the window is open at its top, the grain the baseline is stored at
export function nightWindow(
    startMinutes: number,
    endMinutes: number
): NightWindow {
    const hoursOfDay = new Set<number>();
    for (const range of windowRanges(
        startMinutes,
        endMinutes,
        MINUTES_PER_DAY
    )) {
        for (let hour = 0; hour < HOURS_PER_DAY; hour++) {
            const at = hour * 60;
            if (at >= range.from && at < range.to) hoursOfDay.add(hour);
        }
    }
    return {
        startMinutes,
        endMinutes,
        spanMinutes: windowSpan(startMinutes, endMinutes, MINUTES_PER_DAY),
        hoursOfDay
    };
}

// A non-meter device must not hold the estate at learning forever
export function powerMeters(
    history: readonly MeasurementPointHistoryRow[],
    idMap: Readonly<Record<number, string>>
): number[] {
    const meterIds = new Set<number>();
    for (const row of history) {
        if (row.domain !== DEVICE_POWER_DOMAIN) continue;
        if (row.tag !== POWER_PHASE_TAG && row.tag !== POWER_TOTAL_TAG)
            continue;
        meterIds.add(row.device);
    }
    return [...meterIds]
        .filter((deviceId) => idMap[deviceId] !== undefined)
        .sort((left, right) => left - right);
}

// The rebuild writes all 168 bins, so a missing night bin means no profile, not quiet
export function judgeMeter(
    rows: readonly BaselineRow[],
    window: NightWindow
): MeterVerdict {
    const byHourOfWeek = new Map(
        rows.map((row) => [Number(row.hour_of_week), row])
    );
    const medians: number[] = [];
    let weeksObserved = Number.POSITIVE_INFINITY;
    let ready = true;
    for (let day = 0; day < DAYS_PER_WEEK; day++) {
        for (const hour of window.hoursOfDay) {
            const row = byHourOfWeek.get(day * HOURS_PER_DAY + hour);
            if (!row) {
                ready = false;
                continue;
            }
            weeksObserved = Math.min(weeksObserved, Number(row.weeks_observed));
            if (!row.ready || row.median_val === null) {
                ready = false;
                continue;
            }
            medians.push(Number(row.median_val));
        }
    }
    if (!ready || medians.length === 0) {
        return {
            ready: false,
            meanWatts: null,
            weeksObserved: Number.isFinite(weeksObserved) ? weeksObserved : 0
        };
    }
    const mean =
        medians.reduce((sum, value) => sum + value, 0) / medians.length;
    return {ready: true, meanWatts: mean, weeksObserved};
}

// Mean per meter then summed, the same shape as the learned side, so the numbers compare
export function measuredKw(rows: readonly DevicePowerAvgRow[]): number | null {
    const perDevice = new Map<number, {sum: number; count: number}>();
    for (const row of rows) {
        const watts = Number(row.avg_w);
        if (!Number.isFinite(watts)) continue;
        const entry = perDevice.get(row.device) ?? {sum: 0, count: 0};
        entry.sum += watts;
        entry.count += 1;
        perDevice.set(row.device, entry);
    }
    if (perDevice.size === 0) return null;
    let watts = 0;
    for (const entry of perDevice.values()) watts += entry.sum / entry.count;
    return watts / WATTS_PER_KW;
}

export function roundTo(value: number, digits: number): number {
    const factor = 10 ** digits;
    return Math.round(value * factor) / factor;
}

export function emptyResponse(
    timeZone: string,
    start: string,
    end: string
): EnergyOvernightBaselineResponse {
    return {
        status: 'no_meters',
        timeZone,
        window: {start, end},
        metersConsidered: 0,
        metersReady: 0,
        weeksObserved: 0,
        baselineKw: null,
        lastNightKw: null,
        deviationPct: null
    };
}
