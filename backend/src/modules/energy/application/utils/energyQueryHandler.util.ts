import {
    type EnergyQueryParams,
    type EnergyQueryResponse,
    type EnergyQueryRow
} from '@contracts/energy';
import {DomainError} from '@platform/shared/errors/domainError';

import type {SenderCapabilities} from '../../public/types/energy.query.types';
import type {
    GapScope,
    GapTracking,
    PageMeta,
    SourceGeneration
} from '../types/energyQueryHandlerEnergy.types';
import type {EmIncompleteRange} from '../types/energyRepository.types';

// --- Scaling ----------------------------------------------------------

/** Per-tag divisor applied to raw DB values to reach display units. Unlisted tags use divisor 1. */
const TAG_DIVISOR: Readonly<Record<string, number>> = {
    total_act_energy: 1000, // Wh → kWh
    total_act_ret_energy: 1000, // Wh → kWh
    fund_act_energy: 1000, // Wh → kWh
    fund_act_ret_energy: 1000, // Wh → kWh
    lag_react_energy: 1000, // VARh → kvarh
    lead_react_energy: 1000 // VARh → kvarh
};

export function scale(tag: string, rawValue: unknown): number {
    const n = typeof rawValue === 'number' ? rawValue : Number(rawValue ?? 0);
    const divisor = TAG_DIVISOR[tag] ?? 1;
    return divisor === 1 ? n : n / divisor;
}

export function toIso(bucket: unknown): string {
    if (bucket instanceof Date) return bucket.toISOString();
    if (typeof bucket === 'string') return bucket;
    return String(bucket);
}

// --- Handler ----------------------------------------------------------

// Without groupBy, totals is a silent no-op, so reject it; shared by both query paths
export function assertQueryModifiers(params: EnergyQueryParams): void {
    if (params.totals !== undefined && params.groupBy === undefined) {
        throw DomainError.invalidParams('totals requires groupBy');
    }
    if (
        params.pricing !== undefined &&
        (params.meterIds !== undefined || params.groupBy !== undefined)
    ) {
        throw DomainError.invalidParams(
            'pricing cannot combine with meterIds or groupBy; price a device or dashboard scope'
        );
    }
}

// total is exact when provided, else a lower bound; has_more is the authoritative more-data signal.
export function pagedResponse(
    items: EnergyQueryRow[],
    meta: PageMeta
): EnergyQueryResponse {
    return {
        items,
        total:
            meta.total ?? meta.offset + items.length + (meta.has_more ? 1 : 0),
        limit: meta.limit,
        offset: meta.offset,
        has_more: meta.has_more,
        meta: {
            from: meta.from.toISOString(),
            to: meta.to.toISOString(),
            bucket: meta.bucket,
            executionMs: meta.executionMs
        },
        ...meta.gaps
    };
}

export function canReadDashboardCollection(
    sender: SenderCapabilities
): boolean {
    const ids = sender.getAllowedIdsForComponent('dashboards');
    return ids === null || ids.length > 0;
}

export const NO_GAP_TRACKING: GapTracking = {
    channels: new Set(),
    devices: [],
    untracked: new Set()
};

// A source gap matters only on the generation's channel and inside its binding time.
export function clipToGeneration(
    range: EmIncompleteRange,
    generation: SourceGeneration
): EmIncompleteRange | null {
    if (
        range.device !== generation.device ||
        range.channel !== generation.channel
    ) {
        return null;
    }
    const fromMs = Math.max(range.from.getTime(), generation.fromMs);
    const toMs = Math.min(range.to.getTime(), generation.toMs);
    if (fromMs >= toMs) return null;
    return {...range, from: new Date(fromMs), to: new Date(toMs)};
}

export function rangeKey(range: EmIncompleteRange): string {
    return `${range.device}|${range.channel}|${range.kind}|${range.tag}|${range.from.getTime()}|${range.to.getTime()}`;
}

export function isCustomDevice(scope: GapScope, id: number): boolean {
    return scope.idMap[id]?.startsWith('vdev_') ?? false;
}

export function componentChannel(componentKey: string): number {
    const raw = componentKey.slice(componentKey.lastIndexOf(':') + 1);
    const channel = Number.parseInt(raw, 10);
    return Number.isInteger(channel) && channel >= 0 ? channel : 0;
}

export function isEnergyPhase(value: unknown): value is 'a' | 'b' | 'c' {
    return value === 'a' || value === 'b' || value === 'c';
}

export function aggregateEnergyRows(
    rows: readonly EnergyQueryRow[],
    perDevice: boolean,
    perPhase: boolean
): EnergyQueryRow[] {
    const grouped = new Map<string, EnergyQueryRow>();
    for (const row of rows) {
        const key = `${row.bucket}|${perDevice ? row.device : 0}|${row.tag}|${row.domain}|${perPhase ? (row.phase ?? 'z') : 'z'}`;
        const current = grouped.get(key);
        if (current) {
            current.value += row.value;
            continue;
        }
        grouped.set(key, {
            ...row,
            device: perDevice ? row.device : 0,
            shellyID: perDevice ? row.shellyID : null,
            ...(perPhase && row.phase ? {phase: row.phase} : {})
        });
    }
    return [...grouped.values()];
}

export function compareEnergyRows(
    a: EnergyQueryRow,
    b: EnergyQueryRow
): number {
    return (
        a.bucket.localeCompare(b.bucket) ||
        a.device - b.device ||
        a.tag.localeCompare(b.tag) ||
        a.domain.localeCompare(b.domain) ||
        (a.phase ?? '').localeCompare(b.phase ?? '')
    );
}
