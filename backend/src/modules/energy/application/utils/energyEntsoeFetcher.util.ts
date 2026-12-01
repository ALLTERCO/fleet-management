// ENTSO-E Transparency Platform REST API base URL.
const API_BASE = 'https://web-api.tp.entsoe.eu/api';

/** Build the ENTSO-E A44 day-ahead URL for one date; period bounds are YYYYMMDDHHmm UTC */
export function buildUrl(token: string, area: string, date: string): string {
    // A44 windows run 23:00 the day before to 23:00 that day (UTC, CET+1 markets)
    const d = new Date(`${date}T00:00:00Z`);
    if (!Number.isFinite(d.getTime())) {
        throw new Error(`Invalid date: ${date}`);
    }
    // Widen by 1h each side so DST days are not clipped; the parser maps by timestamp
    const start = new Date(d.getTime() - 2 * 60 * 60_000);
    const end = new Date(d.getTime() + 24 * 60 * 60_000);
    const fmt = (dt: Date) =>
        dt.toISOString().replace(/[-:T]/g, '').slice(0, 12);
    const params = new URLSearchParams({
        securityToken: token,
        documentType: 'A44',
        in_Domain: area,
        out_Domain: area,
        periodStart: fmt(start),
        periodEnd: fmt(end)
    });
    return `${API_BASE}?${params.toString()}`;
}
