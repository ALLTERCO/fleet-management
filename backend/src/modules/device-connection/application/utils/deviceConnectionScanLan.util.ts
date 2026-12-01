import type {
    MdnsRecord,
    ScanLanHit
} from '../types/deviceConnectionScanLan.types';
import type {
    CrossReferenceResult,
    RawHit
} from '../types/discovery/deviceConnectionCrossReference.types';

export function txtMap(records: MdnsRecord[]): Record<string, string> {
    const txt = records.find((r) => r.type === 'TXT');
    if (!txt || !Array.isArray(txt.data)) return {};
    const map: Record<string, string> = {};
    for (const entry of txt.data as Buffer[]) {
        const s = entry.toString('utf8');
        const eq = s.indexOf('=');
        if (eq > 0) map[s.slice(0, eq)] = s.slice(eq + 1);
    }
    return map;
}

export function parseGen(raw: string | undefined): 1 | 2 | 3 | 4 | null {
    const n = Number(raw);
    if (n === 1 || n === 2 || n === 3 || n === 4) return n;
    return null;
}

// alreadyKnown uses org-scoped SQL only; a global registry would leak across tenants
export function composeFinalHits(
    hits: RawHit[],
    refs: CrossReferenceResult
): ScanLanHit[] {
    return hits.map((h) => ({
        ip: h.ip,
        shellyId: h.shellyId,
        model: h.model,
        gen: h.gen,
        mac: h.mac,
        alreadyKnown: refs.known.has(h.shellyId),
        inWaitingRoom: refs.inWaiting.has(h.shellyId)
    }));
}
