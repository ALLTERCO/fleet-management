// Own shapes for the energy live queues port (em_stats batch is EmStatsWriteBatch)
import type {RuntimeMessageDevice} from '@modules/devices/public/types/devices.runtimeMessages.types';
import type {DeviceFence} from './deviceConnection.types';

// Column-wise em counter readings, one array entry per row.
export interface EmCounterReadingBatch {
    p_device: number[];
    p_organization_id?: (string | null)[];
    p_channel: number[];
    p_meter_id: string[];
    p_meter_ts: number[];
    p_received_at: number[];
    p_act_wh: Array<number | null>;
    p_act_ret_wh: Array<number | null>;
    // Per row: the connection that observed it. Present only with the fence on.
    fences?: Array<DeviceFence | undefined>;
}

// One NotifyStatus frame offered to the counter-reading queue.
export interface EmCounterObservationInput {
    deviceId: number;
    organizationId?: string;
    // The meter's own id (shellyID).
    meterId: string;
    // The frame's params (its ts and the changed components).
    params: Record<string, unknown>;
    // The device's merged status after the frame.
    status: Record<string, unknown>;
    receivedAtSec: number;
}

// The device a frame belongs to, as the handler holds it.
export type EnergyLiveDevice = RuntimeMessageDevice;

// One NotifyEvent "data" from an emdata:N / em1data:N component.
export interface EmRecordPushInput {
    device: EnergyLiveDevice;
    component: string;
    event: unknown;
}
