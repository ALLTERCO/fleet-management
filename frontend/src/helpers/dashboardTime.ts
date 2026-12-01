export const DAY_MS = 24 * 60 * 60 * 1000;

// Rolling windows are fixed durations, so a clock change must not stretch them.
export function daysBefore(to: Date, days: number): Date {
    return new Date(to.getTime() - days * DAY_MS);
}

const ROLLING_DAYS = new Map([
    ['24h', 1],
    ['7d', 7],
    ['30d', 30],
    ['90d', 90]
]);

const ZONE_DATE_FORMATS = new Map<string, Intl.DateTimeFormat>();

// Calendar date of an instant in an IANA zone.
export function zoneDate(
    at: Date,
    timeZone: string
): {year: number; month: number; day: number} {
    let format = ZONE_DATE_FORMATS.get(timeZone);
    if (!format) {
        format = new Intl.DateTimeFormat('en-CA', {
            timeZone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
        });
        ZONE_DATE_FORMATS.set(timeZone, format);
    }
    const parts = format.formatToParts(at);
    const part = (type: string) =>
        Number(parts.find((p) => p.type === type)?.value);
    return {year: part('year'), month: part('month'), day: part('day')};
}

// Start of a calendar date in a zone: the first instant that shows that date there, so a midnight skipped by a clock change starts the day at 01:00.
export function zoneDayStart(
    year: number,
    month: number,
    day: number,
    timeZone: string
): Date {
    // Date.UTC folds an overflowing month or day into the next one.
    const target = Date.UTC(year, month - 1, day);
    const dateAt = (ms: number) => {
        const d = zoneDate(new Date(ms), timeZone);
        return Date.UTC(d.year, d.month - 1, d.day);
    };
    // Zone offsets lie within -12 h and +14 h, so the start lies in this span.
    let lo = Math.floor((target - 15 * 3_600_000) / 60_000);
    let hi = Math.floor((target + 13 * 3_600_000) / 60_000);
    while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        if (dateAt(mid * 60_000) >= target) hi = mid;
        else lo = mid + 1;
    }
    return new Date(lo * 60_000);
}

// Local midnight of the zone day holding `at`, moved by whole calendar days.
export function startOfZoneDay(at: Date, timeZone: string, addDays = 0): Date {
    const d = zoneDate(at, timeZone);
    return zoneDayStart(d.year, d.month, d.day + addDays, timeZone);
}

// Window edges at local midnights in the dashboard zone: "7d" is six full days plus today.
function zonePresetRange(
    p: {key: string; from?: string; to?: string},
    now: Date,
    timeZone: string
): {from: string; to: string} | null {
    const range = (from: Date, to: Date) => ({
        from: from.toISOString(),
        to: to.toISOString()
    });
    if (p.key === 'custom' && p.from && p.to) {
        const [fy, fm, fd] = p.from.split('-').map(Number);
        const [ty, tm, td] = p.to.split('-').map(Number);
        if (![fy, fm, fd, ty, tm, td].every(Number.isInteger)) return null;
        const from = zoneDayStart(fy, fm, fd, timeZone);
        const to = zoneDayStart(ty, tm, td + 1, timeZone);
        return from < to ? range(from, to) : null;
    }
    const today = zoneDate(now, timeZone);
    const days = ROLLING_DAYS.get(p.key);
    if (p.key === '24h') return range(daysBefore(now, 1), now);
    if (days) return range(startOfZoneDay(now, timeZone, 1 - days), now);
    const start = (month: number, yearOffset = 0) =>
        zoneDayStart(today.year + yearOffset, month, 1, timeZone);
    if (p.key === 'month') return range(start(today.month), now);
    if (p.key === 'last_month')
        return range(start(today.month - 1), start(today.month));
    if (p.key === 'ytd') return range(start(1), now);
    if (p.key === 'last_year') return range(start(1, -1), start(1));
    return range(now, now);
}

// Range-preset key to ISO from/to; with a zone, days start at local midnight there, else calendar presets follow the browser's dates. Null for an invalid custom range.
export function presetRange(
    p: {key: string; from?: string; to?: string},
    now = new Date(),
    timeZone?: string | null
): {from: string; to: string} | null {
    if (timeZone) return zonePresetRange(p, now, timeZone);
    if (p.key === 'custom' && p.from && p.to) {
        // Date inputs are day-only; span the full to-day (inclusive) to 23:59:59.
        const from = new Date(`${p.from}T00:00:00.000Z`);
        const to = new Date(`${p.to}T23:59:59.999Z`);
        if (
            Number.isNaN(from.getTime()) ||
            Number.isNaN(to.getTime()) ||
            from > to
        )
            return null;
        return {from: from.toISOString(), to: to.toISOString()};
    }
    const to = new Date(now);
    const days = ROLLING_DAYS.get(p.key);
    const from = days ? daysBefore(to, days) : new Date(to);
    if (p.key === 'month') from.setDate(1);
    else if (p.key === 'last_month') {
        from.setMonth(from.getMonth() - 1, 1);
        to.setDate(0);
    } else if (p.key === 'ytd') from.setMonth(0, 1);
    else if (p.key === 'last_year') {
        from.setFullYear(from.getFullYear() - 1, 0, 1);
        to.setFullYear(to.getFullYear() - 1, 11, 31);
    }
    return {from: from.toISOString(), to: to.toISOString()};
}

// Negative deltas collapse to "just now" — clock-skew safety.
export function formatRelative(elapsedMs: number): string {
    if (elapsedMs < 0) return 'just now';
    const sec = Math.floor(elapsedMs / 1000);
    if (sec < 60) return `${sec}s ago`;
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}m ago`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr}h ago`;
    const day = Math.floor(hr / 24);
    if (day < 30) return `${day}d ago`;
    const mo = Math.floor(day / 30);
    if (mo < 12) return `${mo}mo ago`;
    return `${Math.floor(mo / 12)}y ago`;
}

export function isStale(
    lastUpdateMs: number | undefined,
    expectedIntervalMs: number | undefined,
    nowMs: number
): boolean {
    if (!lastUpdateMs || !expectedIntervalMs) return false;
    return nowMs - lastUpdateMs > expectedIntervalMs;
}
