export function key(deviceId: string, slot: string): string {
    return `${deviceId}:${slot}`;
}
