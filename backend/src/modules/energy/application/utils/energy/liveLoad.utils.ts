// Sum of live active power (W) over online meters; gross, so exports do not subtract

import {devicePowerChannels} from './livePowerChannels.utils';

import type {DeviceStatusView} from '../../../public/types/energy.live.types';

export function sumLiveLoad(devices: readonly DeviceStatusView[]): number {
    let total = 0;
    for (const dev of devices) {
        for (const channel of devicePowerChannels(dev)) {
            if (channel.watts > 0) total += channel.watts;
        }
    }
    return total;
}
