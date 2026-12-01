// One grouper shared by report and live group-by so they cannot drift; one tag per bucket
import {meterTagsForUtility} from '@contracts/energy';

import type {
    EnergyGroupDimension,
    EnergyGroupRow,
    EnergyLogicalMeter,
    EnergyQueryRow
} from '@contracts/energy';
import type {
    AddToSlotParams,
    MeterBucket,
    Slot
} from '../types/energyMeterGrouping.types';

// Electric folds consumption only (export would over-report); first tag with data wins
export function meterMetric(utilityType: string): {
    tags: readonly string[];
    unit: string;
} {
    if (utilityType === 'gas' || utilityType === 'water') {
        return {tags: meterTagsForUtility(utilityType), unit: 'volume'};
    }
    if (utilityType === 'heat') {
        return {tags: meterTagsForUtility('heat'), unit: 'kWh'};
    }
    return {tags: meterTagsForUtility('electric'), unit: 'kWh'};
}

// Volume keeps its real unit so m3 and l never fold together (5 m3 + 3000 l is not 3005)
const TAG_DISPLAY_UNIT: Record<string, string> = {
    volume_m3: 'm3',
    volume_returned_m3: 'm3',
    volume_l: 'l',
    thermal_energy_kwh: 'kWh',
    total_act_energy: 'kWh'
};

export function groupMeterRows(
    meterRows: ReadonlyArray<EnergyQueryRow>,
    meters: ReadonlyArray<EnergyLogicalMeter>,
    opts: {
        dimension: EnergyGroupDimension;
        totals: boolean;
        // Only for the 'meter' dimension; aggregate dimensions exclude formulas (double-count)
        includeFormula?: boolean;
    }
): EnergyGroupRow[] {
    const included = indexMeters(meters, opts.includeFormula ?? false);
    const perMeterBucket = collectPerMeterBucket(meterRows, included);
    const outBucket = opts.totals ? earliestBucket(perMeterBucket) : undefined;
    const slots = foldIntoDimension(
        perMeterBucket,
        included,
        opts.dimension,
        outBucket
    );
    return sortRows(toRows(slots, opts.dimension));
}

// Formulas are excluded from aggregate dimensions (double-count); 'meter' opts in
function indexMeters(
    meters: ReadonlyArray<EnergyLogicalMeter>,
    includeFormula: boolean
): Map<number, EnergyLogicalMeter> {
    const index = new Map<number, EnergyLogicalMeter>();
    for (const meter of meters) {
        if (!includeFormula && meter.aggregationMode === 'formula') continue;
        index.set(meter.id, meter);
    }
    return index;
}

function collectPerMeterBucket(
    rows: ReadonlyArray<EnergyQueryRow>,
    included: ReadonlyMap<number, EnergyLogicalMeter>
): MeterBucket[] {
    const index = new Map<string, MeterBucket>();
    for (const row of rows) {
        if (row.meterId === undefined || !included.has(row.meterId)) continue;
        const key = `${row.meterId}|${row.bucket}`;
        const entry = index.get(key) ?? {
            meterId: row.meterId,
            bucket: row.bucket,
            byTag: new Map<string, number>()
        };
        entry.byTag.set(row.tag, (entry.byTag.get(row.tag) ?? 0) + row.value);
        index.set(key, entry);
    }
    return [...index.values()];
}

function earliestBucket(entries: ReadonlyArray<MeterBucket>): string {
    let earliest: string | undefined;
    for (const e of entries) {
        if (earliest === undefined || e.bucket < earliest) earliest = e.bucket;
    }
    return earliest ?? '';
}

function foldIntoDimension(
    entries: ReadonlyArray<MeterBucket>,
    included: ReadonlyMap<number, EnergyLogicalMeter>,
    dimension: EnergyGroupDimension,
    totalsBucket: string | undefined
): Map<string, Slot> {
    const slots = new Map<string, Slot>();
    for (const entry of entries) {
        const meter = included.get(entry.meterId);
        if (!meter) continue;
        const metric = meterMetric(meter.utilityType);
        const match = firstTagMatch(entry.byTag, metric.tags);
        if (match === undefined) continue;
        const group = dimensionOf(meter, dimension);
        if (group === null) continue;
        const bucket = totalsBucket ?? entry.bucket;
        // Unit follows the actual matched tag, so unlike volume units never sum.
        const unit = TAG_DISPLAY_UNIT[match.tag] ?? metric.unit;
        addToSlot({slots, bucket, unit, group, value: match.value});
    }
    return slots;
}

function firstTagMatch(
    byTag: ReadonlyMap<string, number>,
    tags: readonly string[]
): {tag: string; value: number} | undefined {
    for (const tag of tags) {
        const value = byTag.get(tag);
        if (value !== undefined) return {tag, value};
    }
    return undefined;
}

// Null means no value on this dimension; the meter drops out, matching the report's sumBy
export function dimensionOf(
    meter: EnergyLogicalMeter,
    dimension: EnergyGroupDimension
): {key: string; label: string} | null {
    if (dimension === 'meter') {
        return {key: String(meter.id), label: meter.name};
    }
    if (dimension === 'role') return {key: meter.role, label: meter.role};
    if (dimension === 'utility') {
        return {key: meter.utilityType, label: meter.utilityType};
    }
    if (!meter.kindId) return null;
    return {key: meter.kindId, label: meter.kindId};
}

function addToSlot({slots, bucket, unit, group, value}: AddToSlotParams): void {
    const slotKey = `${bucket}|${unit}|${group.key}`;
    const slot = slots.get(slotKey);
    if (slot) {
        slot.value += value;
        return;
    }
    slots.set(slotKey, {
        bucket,
        key: group.key,
        label: group.label,
        unit,
        value
    });
}

function toRows(
    slots: ReadonlyMap<string, Slot>,
    dimension: EnergyGroupDimension
): EnergyGroupRow[] {
    return [...slots.values()].map((s) => ({
        bucket: s.bucket,
        groupBy: dimension,
        key: s.key,
        label: s.label,
        unit: s.unit,
        value: s.value
    }));
}

// Bucket ascending for the chart, then value descending, matching the report's group order
function sortRows(rows: EnergyGroupRow[]): EnergyGroupRow[] {
    return rows.sort((a, b) => {
        if (a.bucket !== b.bucket) return a.bucket < b.bucket ? -1 : 1;
        return b.value - a.value;
    });
}
