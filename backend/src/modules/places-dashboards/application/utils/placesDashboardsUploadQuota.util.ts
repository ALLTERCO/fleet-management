// null = no cap; 0 = no room for one more largest upload; 15 is our own default
export function effectiveUserSessionCap(
    configured: number,
    freeBytes: number | null,
    largestUploadBytes: number
): number | null {
    if (configured <= 0) return null;
    if (freeBytes === null) return configured;
    return Math.min(configured, Math.floor(freeBytes / largestUploadBytes));
}
