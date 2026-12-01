// Which day a bucket falls in, in which zone, and the identity telling stored from stale

import {
    dateInZone,
    type LocalDate
} from '@platform/shared/services/localTimeInZone';
import {localMidnightToUtc} from '@platform/shared/services/reportPeriod';

import {STEP_MS} from '../../utils/energyCostDay.util';

import type {LocalDay} from '../../types/energyCostDay.types';

/** Local days by zone and instant; one per call site, as rows repeat their buckets. */
export function localDays(): (ms: number, zone: string) => LocalDay {
    const seen = new Map<string, LocalDay>();
    return (ms, zone) => {
        const key = `${zone}|${ms}`;
        let day = seen.get(key);
        if (!day) {
            day = localDayAt(ms, zone);
            seen.set(key, day);
        }
        return day;
    };
}

export function localDayAt(ms: number, zone: string): LocalDay {
    const local = dateInZone(new Date(ms), zone);
    const next = new Date(Date.UTC(local.year, local.month - 1, local.day + 1));
    const day = {
        start: dayStart(local, zone),
        end: dayStart(
            {
                year: next.getUTCFullYear(),
                month: next.getUTCMonth() + 1,
                day: next.getUTCDate()
            },
            zone
        )
    };
    if (!(day.start <= ms && ms < day.end)) {
        throw new Error(
            `no local day of ${zone} holds ${new Date(ms).toISOString()}`
        );
    }
    return day;
}

// The first 15-minute instant of a local date; a midnight a DST change skips or repeats moves it.
function dayStart(local: LocalDate, zone: string): number {
    const key = dateKey(local);
    const keyAt = (at: number) => dateKey(dateInZone(new Date(at), zone));
    let at = localMidnightToUtc(local, zone).getTime();
    for (let i = 0; keyAt(at) < key; i++) {
        if (i > 8) throw new Error(`no start of ${key} in ${zone}`);
        at += STEP_MS;
    }
    for (let i = 0; keyAt(at - STEP_MS) === key; i++) {
        if (i > 8) throw new Error(`no start of ${key} in ${zone}`);
        at -= STEP_MS;
    }
    return at;
}

function dateKey(local: LocalDate): number {
    return local.year * 10_000 + local.month * 100 + local.day;
}

/** The first local midnight at or after an instant. */
export function nextLocalMidnight(ms: number, zone: string): number {
    const day = localDayAt(ms, zone);
    return day.start === ms ? ms : day.end;
}

/** The last local midnight at or before an instant. */
export function lastLocalMidnight(ms: number, zone: string): number {
    return localDayAt(ms, zone).start;
}
