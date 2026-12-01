import type {MeasurementField} from '../types/energyEmRecordRows.types';
import type {
    EmRecordRow,
    EmRecordStatsRows,
    IndexedField,
    RecordApparentValues,
    RecordEnergySource
} from '../types/energyEmRecordRowsDevice.types';

// Every per-phase record key -> its tag; averages reuse the live tags, extremes the min_/max_ tags.
const RECORD_KEY_TAGS: ReadonlyArray<readonly [string, string]> = [
    ['total_act_energy', 'total_act_energy'],
    ['fund_act_energy', 'fund_act_energy'],
    ['total_act_ret_energy', 'total_act_ret_energy'],
    ['fund_act_ret_energy', 'fund_act_ret_energy'],
    ['lag_react_energy', 'lag_react_energy'],
    ['lead_react_energy', 'lead_react_energy'],
    ['max_act_power', 'max_power'],
    ['min_act_power', 'min_power'],
    ['max_aprt_power', 'max_apparent_power'],
    ['min_aprt_power', 'min_apparent_power'],
    ['max_voltage', 'max_voltage'],
    ['min_voltage', 'min_voltage'],
    ['avg_voltage', 'voltage'],
    ['max_current', 'max_current'],
    ['min_current', 'min_current'],
    ['avg_current', 'current']
];

// Neutral-line keys carry no phase prefix; stored on phase 'z' like live n_current.
const DEVICE_RECORD_KEY_TAGS: ReadonlyArray<readonly [string, string]> = [
    ['n_max_current', 'max_neutral_current'],
    ['n_min_current', 'min_neutral_current'],
    ['n_avg_current', 'neutral_current']
];

export function measurementFields(phases?: string[]): MeasurementField[] {
    const perPhase = RECORD_KEY_TAGS.flatMap(([key, tag]) => {
        if (!phases) return [{name: key, ref: tag}];
        return phases.map((phase) => ({
            name: `${phase}_${key}`,
            phase,
            ref: tag
        }));
    });
    const deviceWide = DEVICE_RECORD_KEY_TAGS.map(([key, tag]) => ({
        name: key,
        ref: tag
    }));
    return [...perPhase, ...deviceWide];
}

// Whether a record with these keys yields any stored row.
export function hasStoredFields(input: {
    keys: readonly string[];
    phases?: string[];
}): boolean {
    return measurementFields(input.phases).some((f) =>
        input.keys.includes(f.name)
    );
}

// stats.val is REAL; a larger magnitude makes PostgreSQL reject the whole block
const EM_STATS_VALUE_LIMIT = 3.4028234663852886e38;

export function isStorableEmValue(value: unknown): value is number {
    return (
        typeof value === 'number' &&
        Number.isFinite(value) &&
        Math.abs(value) <= EM_STATS_VALUE_LIMIT
    );
}

function fieldIndex(
    fields: readonly IndexedField[],
    wanted: {ref: string; phase?: string}
): number | undefined {
    return fields.find((f) => f.ref === wanted.ref && f.phase === wanted.phase)
        ?.idx;
}

// Per phase: both active energies, plus reactive energy when both its keys exist.
export function recordEnergySources(
    fields: readonly IndexedField[]
): RecordEnergySource[] {
    return fields
        .filter((f) => f.ref === 'total_act_energy')
        .flatMap((act) => {
            const phase = act.phase;
            const retIdx = fieldIndex(fields, {
                ref: 'total_act_ret_energy',
                phase
            });
            if (retIdx === undefined) return [];
            const lagIdx = fieldIndex(fields, {ref: 'lag_react_energy', phase});
            const leadIdx = fieldIndex(fields, {
                ref: 'lead_react_energy',
                phase
            });
            const reactive =
                lagIdx !== undefined && leadIdx !== undefined
                    ? {lagIdx, leadIdx}
                    : undefined;
            return [{phase, actIdx: act.idx, retIdx, reactive}];
        });
}

function averageActivePowerW(input: {
    actWh: unknown;
    retWh: unknown;
    periodS: number;
}): number | null {
    if (!isStorableEmValue(input.actWh) || !isStorableEmValue(input.retWh)) {
        return null;
    }
    const watts = ((input.actWh - input.retWh) * 3600) / input.periodS;
    return isStorableEmValue(watts) ? watts : null;
}

// Utility billing ("vectorial"): S = |(net P, net Q)| energy, demand = S / period, pf = P / S.
export function recordApparentValues(input: {
    actWh: unknown;
    retWh: unknown;
    lagVarh: unknown;
    leadVarh: unknown;
    periodS: number;
}): RecordApparentValues | null {
    const energies = [input.actWh, input.retWh, input.lagVarh, input.leadVarh];
    if (!energies.every(isStorableEmValue)) return null;
    const [act, ret, lag, lead] = energies as number[];
    const activeWh = act - ret;
    const apparentVAh = Math.hypot(activeWh, lag - lead);
    const apparentVA = (apparentVAh * 3600) / input.periodS;
    if (!isStorableEmValue(apparentVA)) return null;
    return {
        apparentVA,
        powerFactor: apparentVAh > 0 ? activeWh / apparentVAh : null
    };
}

export function pushEmRecordRow(
    rows: EmRecordStatsRows,
    row: EmRecordRow & {device: number; channel: number}
): void {
    rows.p_device.push(row.device);
    rows.p_tag.push(row.tag);
    rows.p_domain.push('ac_mains');
    rows.p_phase.push(row.phase || 'z');
    rows.p_channel.push(row.channel);
    rows.p_ts.push(row.ts);
    rows.p_val.push(row.val);
    rows.p_period.push(row.period);
}

// Power, apparent power and power factor come from the record's own energies.
export function derivedRecordRows(input: {
    record: number[];
    ts: number;
    period: number;
    source: RecordEnergySource;
}): EmRecordRow[] {
    const {record, source} = input;
    const row = (tag: string, val: number): EmRecordRow => ({
        tag,
        phase: source.phase,
        ts: input.ts,
        val,
        period: input.period
    });
    const out: EmRecordRow[] = [];
    const watts = averageActivePowerW({
        actWh: record[source.actIdx],
        retWh: record[source.retIdx],
        periodS: input.period
    });
    if (watts !== null) out.push(row('power', watts));
    if (!source.reactive) return out;
    const apparent = recordApparentValues({
        actWh: record[source.actIdx],
        retWh: record[source.retIdx],
        lagVarh: record[source.reactive.lagIdx],
        leadVarh: record[source.reactive.leadIdx],
        periodS: input.period
    });
    if (!apparent) return out;
    out.push(row('apparent_power', apparent.apparentVA));
    if (apparent.powerFactor !== null) {
        out.push(row('power_factor', apparent.powerFactor));
    }
    return out;
}
