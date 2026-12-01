// Live power per logical meter: a channel belongs to the meter owning that (device, channe

import type {
    DeviceLive,
    MeterDeviceChannels,
    MeterLiveResult
} from '../../../public/types/energy.live.types';

export type {
    DeviceLive,
    MeterDeviceChannels,
    MeterLiveResult
} from '../../../public/types/energy.live.types';

export function meterLiveWatts(
    meters: ReadonlyArray<MeterDeviceChannels>,
    deviceLive: ReadonlyMap<number, DeviceLive>
): MeterLiveResult {
    const perMeter = meters.map((m) => ({
        meterId: m.id,
        watts: meterWatts(m, deviceLive)
    }));
    const total = perMeter.reduce((acc, m) => acc + m.watts, 0);
    return {perMeter, total, onlineDevices: countOnline(meters, deviceLive)};
}

function meterWatts(
    meter: MeterDeviceChannels,
    deviceLive: ReadonlyMap<number, DeviceLive>
): number {
    let watts = 0;
    const seen = new Set<string>();
    for (const p of meter.points) {
        const key = `${p.deviceId}|${p.channel}`;
        if (seen.has(key)) continue; // a/b/c points share one channel
        seen.add(key);
        const live = deviceLive.get(p.deviceId);
        if (!live) continue;
        for (const c of live.channels) {
            if (parseChannel(c.componentKey) === p.channel) watts += c.watts;
        }
    }
    return watts;
}

function countOnline(
    meters: ReadonlyArray<MeterDeviceChannels>,
    deviceLive: ReadonlyMap<number, DeviceLive>
): number {
    const devices = new Set<number>();
    for (const m of meters) for (const p of m.points) devices.add(p.deviceId);
    let online = 0;
    for (const deviceId of devices) {
        if (deviceLive.get(deviceId)?.online) online++;
    }
    return online;
}

function parseChannel(componentKey: string): number {
    const colon = componentKey.indexOf(':');
    if (colon === -1) return 0;
    return Number.parseInt(componentKey.slice(colon + 1), 10) || 0;
}
