// Loop shared by both event transports; each pass re-checks credential, lease and org

import {holdsLease, pause} from '../../utils/aiAssistantMcpEventFollow.util';

import type {
    EventFollowEnd,
    EventReader
} from '../../types/aiAssistantMcpEventFollow.types';
import type {EventFollow} from '../../types/aiAssistantMcpEventFollowAi.types';

async function followSubscription(
    follow: EventFollow,
    reader: EventReader,
    subscription: {uri: string; cursor?: string}
): Promise<EventFollowEnd | undefined> {
    // Both re-run governed reads, so revoked access stops a resource before delivery
    await reader.validate(subscription.uri);
    const polled = await reader.poll(subscription.uri, subscription.cursor);
    if (!(await holdsLease(follow))) return 'lease';
    if (
        polled.gap &&
        !(await follow.deliver({uri: subscription.uri, gap: true}))
    )
        return 'closed';
    if (
        polled.changed &&
        !(await follow.deliver({uri: subscription.uri, gap: false}))
    )
        return 'closed';
    const moved = await follow.streams.updateCursor(
        follow.sessionId,
        follow.principal,
        subscription.uri,
        polled.cursor,
        follow.readerOwner
    );
    return moved ? undefined : 'lease';
}

async function followOnce(
    follow: EventFollow
): Promise<EventFollowEnd | undefined> {
    const reader = await follow.currentReader();
    if (!reader) return 'credential';
    if (
        !(await follow.streams.renewReader(
            follow.sessionId,
            follow.readerOwner
        ))
    )
        return 'lease';
    if (!(await follow.policyEnabled())) return 'policy';
    const subscriptions = await follow.streams.listSubscriptions(
        follow.sessionId,
        follow.principal
    );
    for (const subscription of subscriptions) {
        if (!follow.open()) return 'closed';
        const end = await followSubscription(follow, reader, subscription);
        if (end) return end;
    }
    return undefined;
}

/** Follows until the transport closes or something stops admitting it. */
export async function followEventSubscriptions(
    follow: EventFollow
): Promise<EventFollowEnd> {
    while (follow.open()) {
        let end: EventFollowEnd | undefined;
        try {
            end = await followOnce(follow);
        } catch (error) {
            follow.reportFailure(error);
            return 'failed';
        }
        if (end) return end;
        await pause(follow.pollIntervalMs);
    }
    return 'closed';
}
