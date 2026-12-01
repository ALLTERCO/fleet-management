// Manual TOU windows must cover all time, else an uncovered minute bills 0; live exempt

import {
    daysMaskSelects,
    parseTimeOfDay,
    priorDay,
    windowRanges
} from '@platform/rpc/utils/timeWindow';
import {DomainError} from '@platform/shared/errors/domainError';
import {MINUTES_PER_DAY} from '@platform/shared/utils/timeUnits';

import {seasonContains} from './energyTariffResolver.util';

import type {
    TariffBlockSpec,
    TariffDemandSeasonSpec,
    TariffDemandWindowSpec,
    TariffSeasonSpec,
    TariffSpec,
    TariffWindowSpec
} from '@contracts/tariff';

// Mark minutes a window covers per weekday; overnight spill belongs to the prior weekday
function markWindow(
    covered: boolean[],
    window: TariffWindowSpec,
    sampleDay: number
): void {
    const start = parseTimeOfDay(window.startTime);
    const end = parseTimeOfDay(window.endTime);
    if (start === null || end === null) return;
    for (const range of windowRanges(start, end, MINUTES_PER_DAY)) {
        const owningDay = range.afterMidnight ? priorDay(sampleDay) : sampleDay;
        if (!daysMaskSelects(window.daysMask, owningDay)) continue;
        for (let i = range.from; i < range.to; i++) covered[i] = true;
    }
}

function firstGapMinute(covered: boolean[]): number | null {
    for (let i = 0; i < MINUTES_PER_DAY; i++) if (!covered[i]) return i;
    return null;
}

function formatMinute(minute: number): string {
    const h = String(Math.floor(minute / 60)).padStart(2, '0');
    const m = String(minute % 60).padStart(2, '0');
    return `${h}:${m}`;
}

const WEEKDAY_LABEL = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function assertSeasonCovered(season: TariffSeasonSpec): void {
    for (let dayBit = 0; dayBit < 7; dayBit++) {
        const covered: boolean[] = new Array(MINUTES_PER_DAY).fill(false);
        for (const window of season.windows) {
            markWindow(covered, window, dayBit);
        }
        const gap = firstGapMinute(covered);
        if (gap !== null) {
            throw new DomainError('ValidationFailed', {
                message:
                    `Tariff windows leave uncovered time in season ` +
                    `${season.startMonthDay}..${season.endMonthDay}: ` +
                    `${WEEKDAY_LABEL[dayBit]} at ${formatMinute(gap)} has no ` +
                    `window and would bill 0. Cover the full day.`
            });
        }
    }
}

function pad2(n: number): string {
    return String(n).padStart(2, '0');
}

// Every 'MM-DD' seasons must cover, walked over a leap year so Date handles month lengths
const LEAP_YEAR = 2024;

function everyMonthDay(): string[] {
    const days: string[] = [];
    const date = new Date(Date.UTC(LEAP_YEAR, 0, 1));
    while (date.getUTCFullYear() === LEAP_YEAR) {
        days.push(`${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`);
        date.setUTCDate(date.getUTCDate() + 1);
    }
    return days;
}

// Seasons must cover every calendar day, else a date gap resolves to no window and bills 0
function assertSeasonsCoverYear(seasons: TariffSeasonSpec[]): void {
    if (seasons.length === 0) {
        throw new DomainError('ValidationFailed', {
            message:
                'A stored tariff needs at least one season covering the year.'
        });
    }
    for (const md of everyMonthDay()) {
        if (!seasons.some((s) => seasonContains(s, md))) {
            throw new DomainError('ValidationFailed', {
                message:
                    `Tariff seasons leave ${md} uncovered — that date would ` +
                    `bill 0. Cover the whole year.`
            });
        }
    }
}

// Same rule as markWindow per (weekday, minute), sharing ranges so they cannot disagree
function demandWindowMatchesMinute(
    window: TariffDemandWindowSpec,
    sampleDay: number,
    minute: number
): boolean {
    const start = parseTimeOfDay(window.startTime);
    const end = parseTimeOfDay(window.endTime);
    if (start === null || end === null) return false;
    return windowRanges(start, end, MINUTES_PER_DAY).some((range) => {
        if (minute < range.from || minute >= range.to) return false;
        const owningDay = range.afterMidnight ? priorDay(sampleDay) : sampleDay;
        return daysMaskSelects(window.daysMask, owningDay);
    });
}

function assertDemandUnambiguous(seasons: TariffDemandSeasonSpec[]): void {
    if (seasons.length === 0) {
        throw new DomainError('ValidationFailed', {
            message: 'Demand pricing needs at least one season.'
        });
    }
    const calendar = new Set(everyMonthDay());
    for (const season of seasons) {
        if (
            !calendar.has(season.startMonthDay) ||
            !calendar.has(season.endMonthDay)
        ) {
            throw new DomainError('ValidationFailed', {
                message: `Demand season ${season.startMonthDay}..${season.endMonthDay} has an invalid calendar date.`
            });
        }
        if (season.windows.length === 0) {
            throw new DomainError('ValidationFailed', {
                message: `Demand season ${season.startMonthDay}..${season.endMonthDay} needs at least one window.`
            });
        }
    }
    for (const md of calendar) {
        if (seasons.filter((season) => seasonContains(season, md)).length > 1) {
            throw new DomainError('ValidationFailed', {
                message: `Demand seasons overlap on ${md}; one instant cannot match two contracts.`
            });
        }
    }
    for (const season of seasons) {
        for (let day = 0; day < 7; day += 1) {
            for (let minute = 0; minute < MINUTES_PER_DAY; minute += 1) {
                if (
                    season.windows.filter((window) =>
                        demandWindowMatchesMinute(window, day, minute)
                    ).length > 1
                ) {
                    throw new DomainError('ValidationFailed', {
                        message: `Demand windows overlap in season ${season.startMonthDay}..${season.endMonthDay} on ${WEEKDAY_LABEL[day]} at ${formatMinute(minute)}.`
                    });
                }
            }
        }
    }
}

// Blocks must be ordered, strictly growing, open at the top, else units skip or bill at 0
function assertBlocksWellFormed(blocks: TariffBlockSpec): void {
    const fail = (message: string): never => {
        throw new DomainError('ValidationFailed', {message});
    };
    let previous = 0;
    for (let index = 0; index < blocks.steps.length; index++) {
        const {upTo} = blocks.steps[index];
        const isLast = index === blocks.steps.length - 1;
        if (upTo === null) {
            if (!isLast) {
                fail(
                    `Block ${index + 1} is unbounded but is not the last block. ` +
                        'Only the highest block may be open-ended.'
                );
            }
            return;
        }
        if (!(upTo > previous)) {
            fail(
                `Block ${index + 1} ends at ${upTo} ${blocks.unit}, which is not ` +
                    `above the previous block's ${previous} ${blocks.unit}. ` +
                    'Blocks must be ordered low to high and strictly growing.'
            );
        }
        if (isLast) {
            fail(
                `The highest block ends at ${upTo} ${blocks.unit}, so use above ` +
                    'it would bill 0. Give the last block upTo: null.'
            );
        }
        previous = upTo;
    }
}

// Windows and blocks are exclusive: both would give two answers for the same kWh
function assertBlockModeConsistent(spec: TariffSpec): void {
    if (spec.kind === 'block' && !spec.blocks) {
        throw new DomainError('ValidationFailed', {
            message:
                "A tariff of kind 'block' needs its consumption blocks. Add " +
                'blocks.steps, or pick a time-based kind.'
        });
    }
    if (spec.kind !== 'block' && spec.blocks) {
        throw new DomainError('ValidationFailed', {
            message:
                `A tariff of kind '${spec.kind}' cannot carry consumption ` +
                "blocks. Set kind to 'block' to price in blocks."
        });
    }
}

// Throws ValidationFailed on first uncovered (season, weekday, minute) or day; not live
export function assertTariffCoverage(spec: TariffSpec): void {
    if (spec.demand) assertDemandUnambiguous(spec.demand.seasons);
    assertBlockModeConsistent(spec);
    if (spec.blocks) assertBlocksWellFormed(spec.blocks);
    // live prices come from a feed and block from usage, so neither needs clock coverage
    if (spec.kind === 'live' || spec.kind === 'block') return;
    assertSeasonsCoverYear(spec.seasons);
    for (const season of spec.seasons) assertSeasonCovered(season);
}
