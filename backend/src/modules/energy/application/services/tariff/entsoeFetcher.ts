import {tuning} from '@platform/config/tuning';

import {buildUrl} from '../../utils/energyEntsoeFetcher.util';
import {parseEntsoeDayAhead} from '../../utils/tariff/entsoeParser.utils';

import type {LivePricePoint} from '../../types/energyEntsoeParser.types';

/** Fetch ENTSO-E day-ahead prices for one date; throws on non-200 or network error */
export async function fetchEntsoeDayAhead(config: {
    token: string;
    area: string;
    date: string;
    expectedCurrency?: string;
}): Promise<LivePricePoint[]> {
    const url = buildUrl(config.token, config.area, config.date);
    let res: Response;
    try {
        res = await fetch(url, {
            signal: AbortSignal.timeout(tuning.tariffPull.fetchTimeoutMs)
        });
    } catch (err) {
        throw new Error(
            `ENTSO-E fetch failed for ${config.area}/${config.date}: ${err}`
        );
    }
    if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(
            `ENTSO-E returned ${res.status} for ${config.area}/${config.date}: ${body.slice(0, 256)}`
        );
    }
    const xml = await res.text();
    return parseEntsoeDayAhead(xml, {
        expectedCurrency: config.expectedCurrency
    });
}
