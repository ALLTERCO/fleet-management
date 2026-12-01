// Meter ownership grain is (device, channel, tag), so picker, save and query agree

export function meterPointKey(
    deviceId: number,
    channel: number,
    tag: string
): string {
    return `${deviceId}|${channel}|${tag}`;
}
