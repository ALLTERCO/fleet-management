import type {
    RawIntensityEntry,
    RawIntensityResponse
} from '../types/energyElectricityMapsProvider.types';
import type {
    HourlyCarbonPoint,
    HourlyCarbonQuery
} from '../types/report/hourlyCarbonProvider';

export function buildHistoryUrl(
    query: HourlyCarbonQuery,
    baseUrl: string
): string {
    const params = new URLSearchParams({zone: query.zoneCode});
    return `${baseUrl}/carbon-intensity/history?${params.toString()}`;
}

export function outcomeFromStatus(
    status: number,
    ok: boolean
): 'success' | 'rate_limited' | 'unauthorized' | 'error' {
    if (status === 429) return 'rate_limited';
    if (status === 401 || status === 403) return 'unauthorized';
    return ok ? 'success' : 'error';
}

export function parseHistory(
    raw: RawIntensityResponse,
    query: HourlyCarbonQuery
): HourlyCarbonPoint[] {
    if (!Array.isArray(raw.history)) return [];
    const startMs = Date.parse(query.start);
    const endMs = Date.parse(query.end);
    const within = (ms: number) =>
        Number.isFinite(startMs) && Number.isFinite(endMs)
            ? ms >= startMs && ms < endMs
            : true;
    const out: HourlyCarbonPoint[] = [];
    for (const entry of raw.history) {
        const point = parseEntry(entry);
        if (point !== null && within(Date.parse(point.hour))) out.push(point);
    }
    return out;
}

function parseEntry(entry: RawIntensityEntry): HourlyCarbonPoint | null {
    if (typeof entry.datetime !== 'string') return null;
    if (typeof entry.carbonIntensity !== 'number') return null;
    if (!Number.isFinite(entry.carbonIntensity)) return null;
    return {hour: entry.datetime, gPerKWh: entry.carbonIntensity};
}
