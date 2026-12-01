import {DomainError} from '@platform/shared/errors/domainError';

import {meterPointKey} from './energy/meterOwnership.utils';

import type {
    EnergyListMeasurementPointsParams,
    EnergyLogicalMeter,
    EnergyMeasurementPoint
} from '@contracts/energy';

export function measurementPointIdentity(
    point: EnergyMeasurementPoint
): string {
    return `${point.deviceId}|${point.channel}|${point.phase}|${point.tag}|${point.electricalDomain}`;
}

// shellyID and scope are mutually exclusive; exactly one is required.
export function scopeSelector(
    p: EnergyListMeasurementPointsParams
): {scope?: never; devices?: string[]} | {scope: NonNullable<typeof p.scope>} {
    const hasShelly = p.shellyID !== undefined;
    const hasScope = p.scope !== undefined;
    if (hasShelly === hasScope) {
        throw DomainError.invalidParams(
            'exactly one of shellyID or scope is required'
        );
    }
    return hasShelly ? {devices: [p.shellyID as string]} : {scope: p.scope};
}

// Keyed by channel, not phase, as in SaveLogicalMeter, so every phase reads assigned
export function buildAssignments(
    meters: readonly EnergyLogicalMeter[]
): Map<string, number> {
    const byPoint = new Map<string, number>();
    for (const m of meters) {
        for (const p of m.points) {
            byPoint.set(meterPointKey(p.deviceId, p.channel, p.tag), m.id);
        }
    }
    return byPoint;
}
