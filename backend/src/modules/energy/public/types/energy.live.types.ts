// Live power contract shared by energy and modules reading live meter power

import type {ActivePowerPhase} from '@contracts/componentPower';

export type Phase = ActivePowerPhase;

export interface PowerChannel {
    // Component instance the reading came from, e.g. "switch:0", "em:0".
    componentKey: string;
    // 'z' = single / whole-component reading; a|b|c = one phase of a meter.
    phase: Phase;
    // Signed instantaneous active power in watts. Caller decides gross vs net.
    watts: number;
}

export interface MeterDeviceChannels {
    id: number;
    points: ReadonlyArray<{deviceId: number; channel: number}>;
}

export interface DeviceLive {
    online: boolean;
    channels: ReadonlyArray<PowerChannel>;
}

// Minimal device shape (status plus connectivity); AbstractDevice satisfies it
export interface DeviceStatusView {
    online: boolean;
    status: Record<string, unknown> | null | undefined;
}

export interface MeterLiveResult {
    perMeter: Array<{meterId: number; watts: number}>;
    total: number;
    onlineDevices: number;
}
