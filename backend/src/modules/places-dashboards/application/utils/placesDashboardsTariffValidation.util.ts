import {MINUTES_PER_DAY} from '@platform/shared/utils/timeUnits';

import type {TariffWindow} from '@contracts/dashboard';
import type {ValidationFailure} from '../types/placesDashboardsTariffValidation.types';
import type {ValidateInput} from '../types/placesDashboardsTariffValidationDashboard.types';

const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;

export function parseHourMinute(value: string): number | null {
    if (!HH_MM.test(value)) return null;
    const [h, m] = value.split(':').map((p) => Number.parseInt(p, 10));
    return h * 60 + m;
}

// Minute-of-day ranges a window covers; a wrap past midnight splits in two
function windowSegments(from: number, to: number): Array<[number, number]> {
    const stop = to === 0 ? MINUTES_PER_DAY : to;
    return stop <= from
        ? [
              [from, MINUTES_PER_DAY],
              [0, stop]
          ]
        : [[from, stop]];
}

// Valid iff windows, split at midnight on a 1440-minute axis, tile the day exactly once
export function tariffWindowsCover24h(windows: TariffWindow[]): boolean {
    if (windows.length === 0) return false;
    const minutes: boolean[] = new Array(MINUTES_PER_DAY).fill(false);
    for (const w of windows) {
        const from = parseHourMinute(w.from);
        const to = parseHourMinute(w.to);
        if (from === null || to === null) return false;
        if (from === to) return false;
        const segments = windowSegments(from, to);
        for (const [s, e] of segments) {
            for (let i = s; i < e; i++) {
                if (minutes[i]) return false; // overlap
                minutes[i] = true;
            }
        }
    }
    return minutes.every((m) => m);
}

// Shared by serve time and the validator's coverage check; null when no band matches
export function bandForLocalMinute(
    minuteOfDay: number,
    windows: TariffWindow[]
): TariffWindow | null {
    if (minuteOfDay < 0 || minuteOfDay >= MINUTES_PER_DAY) return null;
    for (const w of windows) {
        const from = parseHourMinute(w.from);
        const to = parseHourMinute(w.to);
        if (from === null || to === null) continue;
        // The validator rejects zero-length windows, so serve time ignores them too
        if (from === to) continue;
        const stop = to === 0 ? MINUTES_PER_DAY : to;
        const wraps = stop <= from;
        const inWindow = wraps
            ? minuteOfDay >= from || minuteOfDay < stop
            : minuteOfDay >= from && minuteOfDay < stop;
        if (inWindow) return w;
    }
    return null;
}

export function checkWindowsForMode(
    input: ValidateInput
): ValidationFailure | null {
    if (input.tariffMode !== 'tou') return null;
    const w = input.tariffWindows;
    if (!w || w.length === 0) {
        return {error: 'tariff_windows_required', field: 'tariffWindows'};
    }
    if (w.length > 8) {
        return {
            error: 'tariff_windows_empty_or_too_many',
            field: 'tariffWindows'
        };
    }
    return checkCoverage(w, 'tariffWindows');
}

export function checkWeekendOverride(
    input: ValidateInput
): ValidationFailure | null {
    const override = input.tariffWeekendOverride;
    if (override === null) return null;
    if (input.tariffMode === 'single') {
        return {
            error: 'tariff_weekend_override_only_on_split_modes',
            field: 'tariffWeekendOverride'
        };
    }
    if (override.length === 0 || override.length > 8) {
        return {
            error: 'tariff_windows_empty_or_too_many',
            field: 'tariffWeekendOverride'
        };
    }
    return checkCoverage(override, 'tariffWeekendOverride');
}

function checkCoverage(
    windows: TariffWindow[],
    field: string
): ValidationFailure | null {
    for (let i = 0; i < windows.length; i++) {
        const w = windows[i]!;
        if (parseHourMinute(w.from) === null) {
            return {
                error: 'tariff_windows_invalid_time_format',
                field: `${field}[${i}].from`
            };
        }
        if (parseHourMinute(w.to) === null) {
            return {
                error: 'tariff_windows_invalid_time_format',
                field: `${field}[${i}].to`
            };
        }
    }
    if (!tariffWindowsCover24h(windows)) {
        return overlapOrGap(windows, field);
    }
    return null;
}

function overlapOrGap(
    windows: TariffWindow[],
    field: string
): ValidationFailure {
    const minutes: number[] = new Array(MINUTES_PER_DAY).fill(0);
    for (const w of windows) {
        const from = parseHourMinute(w.from);
        const to = parseHourMinute(w.to);
        if (from === null || to === null) continue;
        const segments = windowSegments(from, to);
        for (const [s, e] of segments) {
            for (let i = s; i < e; i++) minutes[i]!++;
        }
    }
    const hasOverlap = minutes.some((m) => m > 1);
    return {
        error: hasOverlap ? 'tariff_windows_overlap' : 'tariff_windows_gap',
        field
    };
}
