import type {EventFollow} from '../types/aiAssistantMcpEventFollowAi.types';

export function pause(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, ms);
        timer.unref?.();
    });
}

// Keeps the lease only while this reader still holds it.
export async function holdsLease(follow: EventFollow): Promise<boolean> {
    return (
        follow.leaseCurrent() &&
        follow.streams.renewReader(follow.sessionId, follow.readerOwner)
    );
}
