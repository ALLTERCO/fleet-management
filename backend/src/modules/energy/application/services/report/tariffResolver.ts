// Manual tariff price at an instant; live tariffs return null; pure, no I/O

import {
    type TariffSeasonSpec,
    type TariffSpec,
    type TariffWindowSpec
} from '@contracts/tariff';
import {isOvernightWindow, priorDay} from '@platform/rpc/utils/timeWindow';
import {
    dateInZone,
    hourInZone,
    weekdayInZone
} from '@platform/shared/services/localTimeInZone';

import {
    bandByPriceRank,
    parseHour,
    seasonContains,
    windowDayContains,
    windowTimeContains
} from '../../utils/energyTariffResolver.util';

import type {TariffPricing} from '../../types/energyTariffResolver.types';

// Shared season+window matching — the core of both exported resolvers.
function resolveWindow(
    tariff: TariffSpec,
    at: Date
): {season: TariffSeasonSpec; window: TariffWindowSpec} | null {
    const tz = tariff.timezone;
    const hour = hourInZone(at, tz);
    const weekday = weekdayInZone(at, tz);
    const local = dateInZone(at, tz);
    const md = `${String(local.month).padStart(2, '0')}-${String(local.day).padStart(2, '0')}`;
    const prior = new Date(
        Date.UTC(local.year, local.month - 1, local.day - 1)
    );
    const priorMd = `${String(prior.getUTCMonth() + 1).padStart(2, '0')}-${String(prior.getUTCDate()).padStart(2, '0')}`;
    const priorWeekday = priorDay(weekday);

    for (const season of tariff.seasons) {
        for (const window of season.windows) {
            const start = parseHour(window.startTime);
            const end = parseHour(window.endTime);
            const overnightAfterMidnight =
                isOvernightWindow(start, end) && hour < end;
            const ownerMd = overnightAfterMidnight ? priorMd : md;
            const ownerWeekday = overnightAfterMidnight
                ? priorWeekday
                : weekday;
            if (
                seasonContains(season, ownerMd) &&
                windowDayContains(window, ownerWeekday) &&
                windowTimeContains(window, hour)
            ) {
                return {season, window};
            }
        }
    }
    return null;
}

/** Contract validity as an inclusive local date in the tariff's zone, shared by every kind */
export function tariffContractCovers(tariff: TariffSpec, at: Date): boolean {
    if (!tariff.effectiveFrom && !tariff.effectiveTo) return true;
    const local = dateInZone(at, tariff.timezone);
    const localDate = `${local.year}-${String(local.month).padStart(2, '0')}-${String(local.day).padStart(2, '0')}`;
    if (tariff.effectiveFrom && localDate < tariff.effectiveFrom) return false;
    if (tariff.effectiveTo && localDate > tariff.effectiveTo) return false;
    return true;
}

/** Price and isDay at an instant; null for live or no match; isDay = season max price */
export function resolveTariffPricing(
    tariff: TariffSpec,
    at: Date
): TariffPricing | null {
    // Live prices come from the feed and block prices from period usage, not the instant alone
    if (tariff.kind === 'live' || tariff.kind === 'block') return null;
    if (!tariffContractCovers(tariff, at)) return null;

    const match = resolveWindow(tariff, at);
    if (!match) return null;

    const {season, window} = match;
    const maxPrice = Math.max(...season.windows.map((w) => w.price));
    return {
        price: window.price,
        isDay: window.price === maxPrice,
        // Declared window name beats the one derived from price order, which only usually matches
        band: window.band ?? bandByPriceRank(season, window.price)
    };
}

/** Price per kWh at an instant, null for live (external) or when no window matches */
export function resolveTariffPrice(
    tariff: TariffSpec,
    at: Date
): number | null {
    return resolveTariffPricing(tariff, at)?.price ?? null;
}
