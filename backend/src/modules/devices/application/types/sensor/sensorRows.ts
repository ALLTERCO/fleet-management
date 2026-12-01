// A captured sensor reading as a row. A leaf module, so capture, the stream and
// its drainer share the shape without importing each other.

import type {SensorSource} from '../../../../../types/api/sensor';

export interface NumericRow {
    device: number;
    organizationId?: string;
    source: SensorSource;
    kind: string;
    channel: number | null;
    ts: number;
    val: number;
}

export interface EventRow {
    device: number;
    organizationId?: string;
    source: SensorSource;
    kind: string;
    channel: number | null;
    ts: number;
    state: number;
    observation?: 'reconnect';
}
