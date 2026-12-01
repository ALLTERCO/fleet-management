// No device id: the device is unknown until it connects; token-only query
export function enrollmentUrl(publicWsBaseUrl: string, token: string): string {
    return `${publicWsBaseUrl}?token=${encodeURIComponent(token)}`;
}

export function expiresAt(validityMinutes: number): Date {
    return new Date(Date.now() + validityMinutes * 60_000);
}
