import {Injectable} from '@nestjs/common';

import {
    publishSession,
    type SessionSignal
} from '../../../../../platform/redis/services/redisSessionSignals.service';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';

type UserSessionSignal = Omit<SessionSignal, 'instanceId'>;
type UserSessionListener = (signal: UserSessionSignal) => void;

/** What SessionNotifications offers its takers. */
export interface SessionNotificationsContract
    extends Pick<
        SessionNotifications,
        'onLocalUserSessionSignal' | 'publishUserSessionSignal'
    > {}

@Injectable()
export class SessionNotifications implements SessionNotificationsContract {
    private readonly logger = getLogger('user-session');

    // Peers never receive their own publish, so this instance's reactions hook here.
    private readonly localListeners = new Set<UserSessionListener>();

    /** Hears every user session signal published on this instance. */
    onLocalUserSessionSignal(listener: UserSessionListener): () => void {
        this.localListeners.add(listener);
        return () => {
            this.localListeners.delete(listener);
        };
    }

    // One failing listener must not stop the others or the peer broadcast.
    private callListener(
        listener: UserSessionListener,
        event: {context: string; signal: UserSessionSignal}
    ): void {
        try {
            listener(event.signal);
        } catch (error) {
            this.logger.error(
                '%s: local session listener failed',
                event.context,
                {
                    err: error
                }
            );
        }
    }

    publishUserSessionSignal(context: string, signal: UserSessionSignal): void {
        for (const listener of this.localListeners) {
            this.callListener(listener, {context, signal});
        }
        void publishSession(signal).catch((error) => {
            this.logger.warn('%s: session signal publish failed', context, {
                err: error
            });
        });
    }
}
