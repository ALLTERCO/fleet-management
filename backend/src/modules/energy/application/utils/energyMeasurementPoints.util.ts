import {meterPointKey} from './energy/meterOwnership.utils';

import type {
    HistoryPoint,
    MeasurementPointFact,
    MeasurementPointMergeInput,
    MergedMeasurementPoint
} from '../../public/types/energy.measurementPoints.types';

// Walks component status to dotted numeric field paths, the names the classifier keys on
export function* flattenNumericFields(
    obj: Record<string, unknown>,
    prefix = ''
): Generator<[string, number]> {
    for (const [key, value] of Object.entries(obj)) {
        const name = prefix ? `${prefix}.${key}` : key;
        if (typeof value === 'number' && Number.isFinite(value)) {
            yield [name, value];
        } else if (value !== null && typeof value === 'object') {
            yield* flattenNumericFields(value as Record<string, unknown>, name);
        }
    }
}

export function pointKey(p: MeasurementPointFact): string {
    return `${p.componentKey}|${p.channel}|${p.phase}|${p.tag}`;
}

// History wins on sample; live adds componentKey and availability; owned per channel+tag
export function mergeMeasurementPoints(
    input: MeasurementPointMergeInput
): MergedMeasurementPoint[] {
    const merged = new Map<string, MergedMeasurementPoint>();
    for (const h of input.history) {
        merged.set(identity(h), historyRow(input.deviceId, input.shellyID, h));
    }
    for (const l of input.live) {
        const key = identity(l);
        const existing = merged.get(key);
        if (existing) {
            existing.source = 'both';
            existing.isLiveNow = true;
            existing.componentKey = l.componentKey;
        } else {
            merged.set(key, liveRow(input.deviceId, input.shellyID, l));
        }
    }
    if (input.assignments) {
        attachAssignments(input.deviceId, merged, input.assignments);
    }
    return [...merged.values()];
}

function identity(p: {
    channel: number;
    phase: string;
    tag: string;
    electricalDomain: string;
}): string {
    return `${p.channel}|${p.phase}|${p.tag}|${p.electricalDomain}`;
}

function historyRow(
    deviceId: number,
    shellyID: string,
    h: HistoryPoint
): MergedMeasurementPoint {
    return {
        deviceId,
        shellyID,
        componentKey: null,
        channel: h.channel,
        phase: h.phase,
        tag: h.tag,
        electricalDomain: h.electricalDomain,
        source: 'history',
        hasHistory: true,
        isLiveNow: false,
        sampleValue: h.sampleValue ?? null,
        sampleTs: h.sampleTs ?? null
    };
}

function liveRow(
    deviceId: number,
    shellyID: string,
    l: MeasurementPointFact
): MergedMeasurementPoint {
    return {
        deviceId,
        shellyID,
        componentKey: l.componentKey,
        channel: l.channel,
        phase: l.phase,
        tag: l.tag,
        electricalDomain: l.electricalDomain,
        source: 'live',
        hasHistory: false,
        isLiveNow: true,
        sampleValue: l.sampleValue,
        sampleTs: null
    };
}

function attachAssignments(
    deviceId: number,
    merged: Map<string, MergedMeasurementPoint>,
    assignments: ReadonlyMap<string, number>
): void {
    for (const p of merged.values()) {
        const meterId = assignments.get(
            meterPointKey(deviceId, p.channel, p.tag)
        );
        if (meterId !== undefined) p.assignedMeterId = meterId;
    }
}

export function parseChannel(componentKey: string): number {
    const colon = componentKey.indexOf(':');
    if (colon === -1) return 0;
    return Number.parseInt(componentKey.slice(colon + 1), 10) || 0;
}
