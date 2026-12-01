// Metrics snapshot hooks: business modules register what the scrape reads, at app start.
export interface ZitadelInboxMetrics {
    queued: number;
    inProgress: number;
    oldestQueuedAgeSeconds: number;
    lastSuccessTimestampSeconds: number;
}

const sources: {zitadelInbox?: () => ZitadelInboxMetrics} = {};

export function registerMetricsSnapshotSource(
    name: 'zitadelInbox',
    read: () => ZitadelInboxMetrics
): void {
    sources[name] = read;
}

/** A copy of the registered snapshot, or identity-access's initial zeros before one is registered. */
export function getZitadelActionInboxSnapshot(): ZitadelInboxMetrics {
    const read = sources.zitadelInbox;
    if (!read) {
        return {
            queued: 0,
            inProgress: 0,
            oldestQueuedAgeSeconds: 0,
            lastSuccessTimestampSeconds: 0
        };
    }
    return {...read()};
}
