// Every instantaneous active-power reading in device status, one per (component, phase)

import {componentPowerReadings} from '@contracts/componentPower';

import type {
    DeviceStatusView,
    PowerChannel
} from '../../../public/types/energy.live.types';

export type {
    DeviceStatusView,
    Phase,
    PowerChannel
} from '../../../public/types/energy.live.types';

export function devicePowerChannels(dev: DeviceStatusView): PowerChannel[] {
    if (!dev.online || !dev.status) return [];
    const channels: PowerChannel[] = [];
    for (const componentKey of Object.keys(dev.status)) {
        const compStatus = dev.status[componentKey];
        if (compStatus === null || typeof compStatus !== 'object') continue;
        for (const reading of componentPowerReadings(
            compStatus as Record<string, unknown>
        )) {
            channels.push({
                componentKey,
                phase: reading.phase,
                watts: reading.watts
            });
        }
    }
    return channels;
}

export function sumChannels(channels: readonly PowerChannel[]): number {
    let total = 0;
    for (const c of channels) total += c.watts;
    return total;
}
