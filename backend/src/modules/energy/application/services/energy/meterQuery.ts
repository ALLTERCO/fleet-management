// Pure attribution of 15-minute channel energy to meters; power/voltage means are rejected

import {
    dateInZone,
    hourInZone
} from '@platform/shared/services/localTimeInZone';

import {
    BUCKET_MS,
    DAY_MS,
    indexMetersByPoint,
    pointKey,
    totalsToRows
} from '../../utils/energyMeterQuery.util';

import type {EnergyBucket, EnergyQueryRow} from '@contracts/energy';
import type {
    ChannelEnergyRow,
    MeterPointSet
} from '../../types/energyMeterQuery.types';

export function attributeMeterEnergy(
    meters: ReadonlyArray<MeterPointSet>,
    rows: ReadonlyArray<ChannelEnergyRow>,
    bucket: EnergyBucket,
    timezone: string | null = null
): EnergyQueryRow[] {
    const intervalMs = BUCKET_MS[bucket];
    if (intervalMs === undefined) {
        throw new Error(`bucket ${bucket} is not supported for meter queries`);
    }
    const metersByPoint = indexMetersByPoint(meters);
    const totals = sumEnergyPerMeterBucket(
        rows,
        metersByPoint,
        intervalMs,
        timezone
    );
    return totalsToRows(totals);
}

function sumEnergyPerMeterBucket(
    rows: ReadonlyArray<ChannelEnergyRow>,
    metersByPoint: Map<string, number[]>,
    intervalMs: number,
    timezone: string | null
): Map<string, number> {
    const totals = new Map<string, number>();
    for (const row of rows) {
        const owners = metersByPoint.get(
            pointKey(row.device, row.channel, row.tag)
        );
        if (!owners) continue;
        const bucketIso = floorToBucket(row.bucket, intervalMs, timezone);
        for (const meterId of owners) {
            const key = `${meterId}\u0000${bucketIso}\u0000${row.tag}`;
            totals.set(key, (totals.get(key) ?? 0) + row.energy_wh);
        }
    }
    return totals;
}

// Local-boundary floor so a half-hour zone (+5:30) aligns hourly buckets to :00 local
function floorToBucket(
    iso: string,
    intervalMs: number,
    timezone: string | null
): string {
    const ms = new Date(iso).getTime();
    if (!timezone) return new Date(ms - (ms % intervalMs)).toISOString();
    if (intervalMs === DAY_MS) return localDayStartIso(ms, timezone);
    const offset = tzOffsetMs(ms, timezone);
    const local = ms + offset;
    return new Date(local - (local % intervalMs) - offset).toISOString();
}

// UTC instant of the local-day start containing `ms`, in `timezone`.
function localDayStartIso(ms: number, timezone: string): string {
    const {year, month, day} = dateInZone(new Date(ms), timezone);
    // Probe at local noon to read the day's offset without DST-midnight edges.
    const offsetMs = tzOffsetMs(Date.UTC(year, month - 1, day, 12), timezone);
    return new Date(Date.UTC(year, month - 1, day) - offsetMs).toISOString();
}

// Zone offset (ms) at an instant: wall-clock-as-UTC minus the real instant.
function tzOffsetMs(ms: number, timezone: string): number {
    const d = dateInZone(new Date(ms), timezone);
    const h = hourInZone(new Date(ms), timezone);
    const wallAsUtc =
        Date.UTC(d.year, d.month - 1, d.day) + Math.round(h * 3_600_000);
    return wallAsUtc - ms;
}
