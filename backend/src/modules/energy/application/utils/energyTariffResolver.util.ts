import {
    TARIFF_BANDS,
    type TariffBand,
    type TariffSeasonSpec,
    type TariffWindowSpec
} from '@contracts/tariff';
import {dayBitIndex, windowContains} from '@platform/rpc/utils/timeWindow';

// daysMask bit0=Mon..bit6=Sun while weekdayInZone returns 0=Sun..6=Sat; map between them
export function parseHour(hhmm: string): number {
    const [h, m] = hhmm.split(':');
    return Number(h) + Number(m) / 60;
}

// Season ranges are inclusive MM-DD string compares; wrap-around spans the new year
export function seasonContains(
    season: Pick<TariffSeasonSpec, 'startMonthDay' | 'endMonthDay'>,
    md: string
): boolean {
    const {startMonthDay: s, endMonthDay: e} = season;
    if (s <= e) return md >= s && md <= e;
    // Wrapped: md is in [start..Dec-31] OR [Jan-01..end].
    return md >= s || md <= e;
}

// Fractional hours so sub-hour window boundaries bill correctly
export function windowTimeContains(
    window: TariffWindowSpec,
    hour: number
): boolean {
    return windowContains(
        parseHour(window.startTime),
        parseHour(window.endTime),
        hour
    );
}

export function windowDayContains(
    window: TariffWindowSpec,
    weekday: number
): boolean {
    return ((window.daysMask >> dayBitIndex(weekday)) & 1) === 1;
}

/** Names price bands priciest first; unnamed for one price or over three rather than guess */
export function bandByPriceRank(
    season: TariffSeasonSpec,
    price: number
): TariffBand | null {
    const distinct = [...new Set(season.windows.map((w) => w.price))].sort(
        (high, low) => low - high
    );
    if (distinct.length < 2 || distinct.length > TARIFF_BANDS.length) {
        return null;
    }
    const rank = distinct.indexOf(price);
    if (rank < 0) return null;
    // Two prices are the ends of the vocabulary: peak and off-peak, no middle.
    return distinct.length === 2 && rank === 1
        ? 'off_peak'
        : TARIFF_BANDS[rank];
}
