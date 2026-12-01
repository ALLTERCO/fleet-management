import type {MeasurementField} from './energyEmRecordRows.types';
import type {EmStatsBatch} from './energyEmStatsQueue.types';

export type EmRecordStatsRows = EmStatsBatch & {
    p_period: number[];
    p_source: string;
};

export type IndexedField = MeasurementField & {idx: number};

export interface RecordEnergySource {
    phase?: string;
    actIdx: number;
    retIdx: number;
    reactive?: {lagIdx: number; leadIdx: number};
}

export interface RecordApparentValues {
    apparentVA: number;
    powerFactor: number | null;
}

export interface EmRecordRow {
    tag: string;
    phase?: string;
    ts: number;
    val: number;
    period: number;
}
