// The highest level one kind of database work reached in each 10 s window.
export const HOLD_PEAK_WINDOW_MS = 10_000;

export interface WindowPeak {
    level: number;
    windowStart: number;
    max: number;
    lastMax: number;
}

export function newWindowPeak(now: number): WindowPeak {
    const windowStart = now - (now % HOLD_PEAK_WINDOW_MS);
    return {level: 0, windowStart, max: 0, lastMax: 0};
}

function rollWindowPeak(peak: WindowPeak, now: number): void {
    const windowStart = now - (now % HOLD_PEAK_WINDOW_MS);
    if (windowStart === peak.windowStart) return;
    // More than one window passed with no change: the level held throughout.
    peak.lastMax =
        windowStart - peak.windowStart > HOLD_PEAK_WINDOW_MS
            ? peak.level
            : peak.max;
    peak.windowStart = windowStart;
    peak.max = peak.level;
}

export function noteWindowPeak(
    peak: WindowPeak,
    level: number,
    now: number
): void {
    rollWindowPeak(peak, now);
    peak.level = level;
    if (level > peak.max) peak.max = level;
}

// The highest level of the last complete window.
export function readWindowPeak(peak: WindowPeak, now: number): number {
    rollWindowPeak(peak, now);
    return peak.lastMax;
}
