import type {LiveDevice} from '@modules/devices/public/types/devices.device.types';
import type {SyncProfile} from '../types/energyShellyEmHandlerServices.types';

/** Detect EM sync profile from em1:N or em:N status keys, no hardcoded model list */
export function detectSyncProfile(device: LiveDevice): SyncProfile | null {
    const status = device.status;
    if (!status) return null;

    // Check for em1:N keys (monophase / single-channel EM)
    const em1Channels: number[] = [];
    for (const key of Object.keys(status)) {
        if (key.startsWith('em1:')) {
            const id = Number.parseInt(key.split(':')[1], 10);
            if (!Number.isNaN(id)) em1Channels.push(id);
        }
    }
    if (em1Channels.length > 0) {
        return {
            method: 'em1data.getdata',
            channels: em1Channels.sort((a, b) => a - b)
        };
    }

    // Check for em:N keys (triphase EM)
    const emChannels: number[] = [];
    for (const key of Object.keys(status)) {
        if (key.startsWith('em:')) {
            const id = Number.parseInt(key.split(':')[1], 10);
            if (!Number.isNaN(id)) emChannels.push(id);
        }
    }
    if (emChannels.length > 0) {
        return {
            method: 'emdata.getdata',
            channels: emChannels.sort((a, b) => a - b),
            phases: ['a', 'b', 'c']
        };
    }

    return null;
}
