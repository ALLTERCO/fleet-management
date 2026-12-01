import type {DeviceFence} from '@modules/device-connection/public/types/deviceConnection.types';
import type {EmDataBlock} from './energyEmRecordRows.types';

export interface EmSyncRecordPush {
    device: number;
    organizationId?: string;
    channel: number;
    phases?: string[];
    keys: string[];
    blocks: EmDataBlock[];
    // The connection that pushed it; the leader drainer writes it later.
    fence?: DeviceFence;
}

export interface EmSyncRecord {
    device: number;
    organizationId?: string;
    channel: number;
    phases?: string[];
    keyset: string;
    ts: number;
    period: number;
    values: unknown[];
    fence?: DeviceFence;
}
