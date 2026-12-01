// Persisted so a leader flip mid-week keeps the run; the prefix keeps a tenant's key in its own pattern.
export function nextTargetRedisKey(keyPrefix: string): string {
    return `${keyPrefix}:firmware-scheduler:next-target-ms`;
}

/** Milliseconds from now until the next Sunday at 03:00 UTC. */
export function msUntilNextSunday3AM(now: Date): number {
    const nextSunday = new Date(now);

    // Find next Sunday in UTC (including today if it is Sunday)
    const daysUntilSunday = (7 - now.getUTCDay()) % 7;
    nextSunday.setUTCDate(now.getUTCDate() + daysUntilSunday);

    // Set to 3 AM UTC (predictable across timezones/DST)
    nextSunday.setUTCHours(3, 0, 0, 0);

    // If we're already past that time, go to next week
    if (nextSunday.getTime() <= now.getTime()) {
        nextSunday.setUTCDate(nextSunday.getUTCDate() + 7);
    }

    return nextSunday.getTime() - now.getTime();
}
