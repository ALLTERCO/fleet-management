import {meterPointKey} from './energy/meterOwnership.utils';

import type {
    EnergyBucket,
    EnergyQueryRow,
    EnergyQueryTag
} from '@contracts/energy';
import type {MeterPointSet} from '../types/energyMeterQuery.types';

export const DAY_MS = 86_400_000;

// The additive counters a meter may sum across its points.
export const METER_ENERGY_TAGS = [
    'total_act_energy',
    'total_act_ret_energy',
    'volume_l',
    'volume_m3',
    'thermal_energy_kwh'
] as const;

// Source grain is 15 minutes; week/month misalign with fixed-ms floors; others rejected
export const BUCKET_MS: Partial<Record<EnergyBucket, number>> = {
    '15 minutes': 900_000,
    '30 minutes': 1_800_000,
    '1 hour': 3_600_000,
    '6 hours': 21_600_000,
    '12 hours': 43_200_000,
    '1 day': 86_400_000
};

const DISPLAY_DIVISOR: Readonly<Record<string, number>> = {
    total_act_energy: 1000,
    total_act_ret_energy: 1000,
    volume_l: 1,
    volume_m3: 1,
    thermal_energy_kwh: 1
};

export function bucketSupportsMeterQuery(bucket: EnergyBucket): boolean {
    return bucket in BUCKET_MS;
}

export function indexMetersByPoint(
    meters: ReadonlyArray<MeterPointSet>
): Map<string, number[]> {
    const index = new Map<string, number[]>();
    for (const meter of meters) {
        for (const p of meter.points) {
            const key = pointKey(p.deviceId, p.channel, p.tag);
            const owners = index.get(key) ?? [];
            // Channel energy already sums phases, so a meter owns a (device, channel, tag) once
            if (!owners.includes(meter.id)) owners.push(meter.id);
            index.set(key, owners);
        }
    }
    return index;
}

export function totalsToRows(totals: Map<string, number>): EnergyQueryRow[] {
    const rows: EnergyQueryRow[] = [];
    for (const [key, rawValue] of totals) {
        const [meterId, bucketIso, tag] = key.split('\u0000');
        rows.push({
            bucket: bucketIso,
            meterId: Number(meterId),
            device: 0,
            shellyID: null,
            tag: tag as EnergyQueryTag,
            // Logical meters aggregate electric energy — ac_mains.
            domain: 'ac_mains',
            value: rawValue / (DISPLAY_DIVISOR[tag] ?? 1)
        });
    }
    return rows.sort(byBucketThenMeter);
}

function byBucketThenMeter(a: EnergyQueryRow, b: EnergyQueryRow): number {
    if (a.bucket !== b.bucket) return a.bucket < b.bucket ? -1 : 1;
    return (a.meterId ?? 0) - (b.meterId ?? 0);
}

// Same ownership grain as the wizard picker and SaveLogicalMeter, so all three agree
export const pointKey = meterPointKey;
