export interface ChannelEnergyRow {
    bucket: string;
    device: number;
    channel: number;
    tag: string;
    energy_wh: number;
}

// A logical meter's id and the (device, channel, tag) points identifying its energy rows
export interface MeterPointSet {
    id: number;
    points: ReadonlyArray<{deviceId: number; channel: number; tag: string}>;
}
