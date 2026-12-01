export function debugKey(organizationId: string, deviceId: string): string {
    return `${organizationId}\n${deviceId}`;
}
