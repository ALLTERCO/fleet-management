import {DomainError} from '@platform/shared/errors/domainError';

import {
    bucketSupportsMeterQuery,
    METER_ENERGY_TAGS
} from './energyMeterQuery.util';

import type {
    EnergyBucket,
    EnergyHistoryCompleteness,
    EnergyLogicalMeter,
    EnergyLogicalMeterPoint,
    EnergyQueryParams,
    EnergyQueryRow,
    EnergyQueryTag
} from '@contracts/energy';
import type {MeterPointSet} from '../types/energyMeterQuery.types';
import type {MeterQueryDeps} from '../types/energyMeterQueryHandler.types';

// A meter's gaps are tracked only when every point is a synced EM channel; a formula needs all its terms tracked.
export function trackedMeterIds(
    meterSets: readonly MeterPointSet[],
    formulas: readonly EnergyLogicalMeter[],
    trackedChannels: ReadonlySet<string>
): Set<number> {
    const tracked = new Set(
        meterSets
            .filter(
                (m) =>
                    m.points.length > 0 &&
                    m.points.every((p) =>
                        trackedChannels.has(`${p.deviceId}|${p.channel}`)
                    )
            )
            .map((m) => m.id)
    );
    for (const formula of formulas) {
        const terms = formula.virtualFormula?.terms ?? [];
        if (terms.length > 0 && terms.every((t) => tracked.has(t.meterId))) {
            tracked.add(formula.id);
        }
    }
    return tracked;
}

export function meterCompleteness(
    trackedMeters: ReadonlySet<number>,
    meterIds: readonly number[]
): EnergyHistoryCompleteness {
    return meterIds.length > 0 && meterIds.every((id) => trackedMeters.has(id))
        ? 'tracked'
        : 'untracked';
}

export function attachBalancePositions(
    rows: readonly EnergyQueryRow[],
    meters: readonly EnergyLogicalMeter[]
): EnergyQueryRow[] {
    const positionByMeter = new Map(
        meters.map((meter) => [
            meter.id,
            meter.balancePosition ?? ('final_consumption' as const)
        ])
    );
    return rows.map((row) => {
        if (row.meterId === undefined) return row;
        return {...row, balancePosition: positionByMeter.get(row.meterId)};
    });
}

export function requireMeterSelector(params: EnergyQueryParams): number[] {
    const meterIds = params.meterIds;
    if (!meterIds || meterIds.length === 0) {
        throw DomainError.invalidParams('meterIds is required');
    }
    if (params.scope !== undefined || params.devices !== undefined) {
        throw DomainError.invalidParams(
            'meterIds is mutually exclusive with scope and devices'
        );
    }
    return meterIds;
}

// Grouped queries fold device and phase away, so combining them is a caller mistake
export function assertGroupable(params: EnergyQueryParams): void {
    if (params.perDevice) {
        throw DomainError.invalidParams(
            'groupBy cannot combine with perDevice'
        );
    }
    if (params.perPhase) {
        throw DomainError.invalidParams('groupBy cannot combine with perPhase');
    }
}

export async function deviceIds(
    shellyIDs: readonly string[],
    deps: MeterQueryDeps
): Promise<Set<number>> {
    if (shellyIDs.length === 0) return new Set();
    const {internalIds} = await deps.repo.resolveDevices(shellyIDs);
    return new Set(internalIds);
}

// A meter is in scope when one of its points reads an in-scope device.
export function metersOnDevices(
    meters: EnergyLogicalMeter[],
    ids: ReadonlySet<number>
): EnergyLogicalMeter[] {
    return meters.filter((m) => m.points.some((p) => ids.has(p.deviceId)));
}

export function assertBucketSupported(bucket: EnergyBucket): void {
    if (!bucketSupportsMeterQuery(bucket)) {
        throw DomainError.invalidParams(
            `bucket '${bucket}' is not supported for meter queries — use 15 minutes through 1 day`
        );
    }
}

export function assertEnergyTags(tags: readonly EnergyQueryTag[]): void {
    const allowed = new Set<string>(METER_ENERGY_TAGS);
    const bad = tags.filter((t) => !allowed.has(t));
    if (bad.length > 0) {
        throw DomainError.invalidParams(
            `meter queries support energy tags only — remove: ${bad.join(', ')}`
        );
    }
}

export function selectMeters(
    all: EnergyLogicalMeter[],
    ids: number[]
): EnergyLogicalMeter[] {
    const wanted = new Set(ids);
    return all.filter((m) => wanted.has(m.id));
}

export function isFormula(m: EnergyLogicalMeter): boolean {
    return m.aggregationMode === 'formula';
}

export function dedupeById(meters: EnergyLogicalMeter[]): EnergyLogicalMeter[] {
    const byId = new Map(meters.map((m) => [m.id, m]));
    return [...byId.values()];
}

export function toMeterPointSets(
    meters: EnergyLogicalMeter[],
    tags: readonly EnergyQueryTag[],
    allowed: Set<number>
): MeterPointSet[] {
    const tagSet = new Set<string>(tags);
    return meters.map((m) => ({
        id: m.id,
        points: m.points
            .filter(
                (p: EnergyLogicalMeterPoint) =>
                    tagSet.has(p.tag) && allowed.has(p.deviceId)
            )
            .map((p) => ({
                deviceId: p.deviceId,
                channel: p.channel,
                tag: p.tag
            }))
    }));
}
