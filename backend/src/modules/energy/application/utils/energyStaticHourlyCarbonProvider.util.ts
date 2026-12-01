// Flat curve used without a real-time API key: the org's LBM g/kWh for every hour
import {HOUR_MS} from '@platform/shared/utils/timeUnits';

import type {
    HourlyCarbonPoint,
    HourlyCarbonProvider,
    HourlyCarbonQuery
} from '../types/report/hourlyCarbonProvider';

export function buildStaticHourlyCarbonProvider(
    factorGPerKWh: number
): HourlyCarbonProvider {
    return {
        source: 'static-lbm',
        async fetchHourly(query) {
            return synthesizeFlatCurve(query, factorGPerKWh);
        }
    };
}

function synthesizeFlatCurve(
    query: HourlyCarbonQuery,
    factorGPerKWh: number
): HourlyCarbonPoint[] {
    const startMs = Date.parse(query.start);
    const endMs = Date.parse(query.end);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return [];
    if (endMs <= startMs) return [];
    const points: HourlyCarbonPoint[] = [];
    for (let t = startMs; t < endMs; t += HOUR_MS) {
        points.push({hour: new Date(t).toISOString(), gPerKWh: factorGPerKWh});
    }
    return points;
}
