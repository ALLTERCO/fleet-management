import type {FrameBuffer} from '../types/energyEmLiveDebugCaptureServices.types';

export function emptyBuffer(): FrameBuffer {
    return {p_device: [], p_ts: [], p_component: [], p_field: [], p_val: []};
}

export function expiryMs(value: string | Date | null): number | null {
    return value === null ? null : new Date(value).getTime();
}
