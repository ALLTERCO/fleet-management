// Measurement points of a device, shared by energy and the modules that list or assign them.

import type {
    DevicesMeasurementPointFact,
    DevicesMeasurementPointSource
} from '@modules/devices/public/types/devices.replacementEnergy.types';
import type {EnergyDomain, EnergyTag} from './energy.types';

// A cached device snapshot; devices owns the definition.
export type MeasurementPointSource = DevicesMeasurementPointSource;

// One measurement point of a device snapshot; devices owns the definition.
export type MeasurementPointFact = DevicesMeasurementPointFact;

// A point with stored history; rows drop componentKey, so the merge takes it from live
export interface HistoryPoint {
    channel: number;
    phase: 'a' | 'b' | 'c' | 'z';
    tag: EnergyTag;
    electricalDomain: EnergyDomain;
    sampleValue?: number | null;
    sampleTs?: string | null;
}

export type PointSource = 'history' | 'live' | 'both';

export interface MergedMeasurementPoint {
    deviceId: number;
    shellyID: string;
    componentKey: string | null;
    channel: number;
    phase: 'a' | 'b' | 'c' | 'z';
    tag: EnergyTag;
    electricalDomain: EnergyDomain;
    source: PointSource;
    hasHistory: boolean;
    isLiveNow: boolean;
    assignedMeterId?: number;
    sampleValue?: number | null;
    sampleTs?: string | null;
}

// What mergeMeasurementPoints takes: a device's persisted and live points.
export interface MeasurementPointMergeInput {
    deviceId: number;
    shellyID: string;
    history: readonly HistoryPoint[];
    live: readonly MeasurementPointFact[];
    assignments?: ReadonlyMap<string, number>;
}
