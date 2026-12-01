// Order: local cache → live sessions → peer signal. Reverse order lets
// a peer's echo reload the stale row before we've cleared it locally.

import {Injectable} from '@nestjs/common';

import {
    disconnectUserSessions,
    refreshUserSessions
} from '../authz/invalidation';
import {evictCachedUserByUserId} from './cache';
import {SessionNotifications} from './sessionNotifications';

export interface EvictionCounts {
    usersEvicted: number;
    sessionsRefreshed: number;
}

export interface EvictOptions {
    // Delete/disable: drop the live sockets, don't just mark them stale.
    // An idle socket never re-introspects, so refresh alone leaves a deleted
    // user connected indefinitely.
    disconnect?: boolean;
    reason?: string;
}

/** What EvictUserSession offers its takers. */
export interface EvictUserSessionContract
    extends Pick<EvictUserSession, 'evictUserSessionEverywhere'> {}

@Injectable()
export class EvictUserSession implements EvictUserSessionContract {
    public constructor(
        private readonly sessionNotifications: SessionNotifications
    ) {}

    evictUserSessionEverywhere(
        userId: string,
        context: string,
        opts: EvictOptions = {}
    ): EvictionCounts {
        if (!userId || userId.trim() === '') {
            throw new Error('userId required');
        }
        const usersEvicted = evictCachedUserByUserId(userId);
        if (opts.disconnect) {
            const reason = opts.reason ?? context;
            const sessionsRefreshed = disconnectUserSessions(userId, reason);
            this.sessionNotifications.publishUserSessionSignal(context, {
                kind: 'force-disconnect',
                userId,
                reason
            });
            return {usersEvicted, sessionsRefreshed};
        }
        const sessionsRefreshed = refreshUserSessions(userId);
        this.sessionNotifications.publishUserSessionSignal(context, {
            kind: 'auth-changed',
            userId
        });
        return {usersEvicted, sessionsRefreshed};
    }
}
