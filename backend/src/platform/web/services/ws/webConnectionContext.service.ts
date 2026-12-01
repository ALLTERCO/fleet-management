import {Injectable} from '@nestjs/common';

import {tuning} from '../../../config/tuning';
import * as Observability from '../../../observability/Observability';
import {publishSession} from '../../../redis/services/redisSessionSignals.service';
import {
    type Disposable,
    DisposableBag
} from '../../../shared/services/disposableBag';
import {ConnectionContextOptions} from '../../types/webConnectionContext.types';
import {
    CLOSE_REPLACED_BY_NEW_CONNECTION,
    CLOSE_SESSION_REAUTH
} from '../../utils/ws/webCloseCodes.util';
import {ConnectionSenderRefresh} from './webConnectionSenderRefresh.service';
import {safeSocketSend} from './webSafeSocketSend.service';
import {releaseSender, tokenExpiryMs} from './webSessionAuthHooks.service';

import type {WebSocket} from 'ws';
import type {
    ConnectionEvent,
    ConnectionHandle,
    ConnectionIndex
} from '../../types/webConnectionContext.types';

const RECENT_EVENTS_CAP = 100;

/** What ConnectionContext offers the registry and the handlers. */
export interface ConnectionContextContract
    extends Pick<
        ConnectionContext,
        | 'socket'
        | 'recordEvent'
        | 'recentEvents'
        | 'refreshOnNextRequest'
        | 'disconnectForAuthChange'
        | 'closeForScope'
        | 'deliveryAllowed'
        | 'endForReauth'
        | 'expireIfEnded'
        | 'signal'
        | 'onClose'
        | 'isResumable'
        | 'holdAfterClose'
        | 'dispose'
        | 'pendingDisposables'
    > {}

// One per accepted client WebSocket. Sole owner of socket close: drains
// registered disposables (LIFO) and aborts the signal on disconnect.
@Injectable()
export class ConnectionContext
    extends ConnectionSenderRefresh
    implements ConnectionContextContract
{
    protected readonly connections: ConnectionIndex;
    readonly socket: WebSocket;
    protected readonly handle: ConnectionHandle = this;
    private readonly abortController = new AbortController();
    private readonly bag = new DisposableBag();
    private afterCloseHold: Promise<void> | undefined;
    private readonly eventLog: ConnectionEvent[] = [];

    constructor(opts: ConnectionContextOptions) {
        super();
        this.connections = opts.connections;
        this.socket = opts.socket;
        this.outboundSender = opts.sender;
        this.token = opts.token;
        this.sourceIp = opts.sourceIp;
        this.connections.register(this);
        this.expiresAtMs = opts.token ? tokenExpiryMs(opts.token) : undefined;
        this.scheduleRecheck(this.connectedAt);
        this.noteUnknownExpiry();
        this.indexSender();
        this.socket.once(
            'close',
            () =>
                void this.dispose().catch((err) =>
                    this.logger.error('connection dispose failed', {err})
                )
        );
    }

    recordEvent(event: ConnectionEvent): void {
        this.eventLog.push(event);
        while (this.eventLog.length > RECENT_EVENTS_CAP) {
            this.eventLog.shift();
        }
    }

    recentEvents(limit = RECENT_EVENTS_CAP): readonly ConnectionEvent[] {
        const start = Math.max(0, this.eventLog.length - limit);
        return this.eventLog.slice(start);
    }

    /** Next request re-resolves the sender; clears decision caches and tells the browser. */
    refreshOnNextRequest(notify: string): void {
        this.lastRefreshedAt = 0;
        this.sender.clearAuthzDecisionCaches();
        safeSocketSend(this.socket, notify);
    }

    /** Auth was revoked: invalidate the token, tell the browser, close the socket. */
    disconnectForAuthChange(notify: string, reason: string): void {
        this.tokenInvalidated = true;
        safeSocketSend(this.socket, notify);
        try {
            this.socket.close(CLOSE_REPLACED_BY_NEW_CONNECTION, reason);
        } catch {
            // socket already closing — fine
        }
    }

    /** The organization closed: invalidate, abort and close the socket. */
    closeForScope(): void {
        this.tokenInvalidated = true;
        this.abortController.abort();
        try {
            this.socket.close(CLOSE_SESSION_REAUTH, 'organization_closed');
        } catch {
            this.socket.terminate();
        }
    }

    /** O(1) pre-push check: false once auth was revoked or the token ended. */
    deliveryAllowed(now = Date.now()): boolean {
        if (this.tokenInvalidated) return false;
        return (
            this.expiresAtMs === undefined ||
            now < this.expiresAtMs + tuning.ws.tokenExpiryGraceMs
        );
    }

    /** Ends the socket so the browser signs in once and reconnects. */
    endForReauth(reason: string): void {
        this.tokenInvalidated = true;
        try {
            this.socket.close(CLOSE_SESSION_REAUTH, reason);
        } catch {
            // socket already closing: fine
        }
    }

    expireIfEnded(now: number): boolean {
        if (this.expiresAtMs === undefined || this.tokenInvalidated) {
            return false;
        }
        if (now < this.expiresAtMs + tuning.ws.tokenExpiryGraceMs) {
            return false;
        }
        Observability.incrementCounter('ws_session_expired_closes');
        this.endForReauth('Token expired');
        return true;
    }

    get signal(): AbortSignal {
        return this.abortController.signal;
    }

    onClose(fn: Disposable): void {
        this.bag.add(fn);
    }

    /** False once auth was revoked; such a session must not be resumed. */
    get isResumable(): boolean {
        return !this.tokenInvalidated;
    }

    /** Resume grace: keep the sender's listeners and tenant index (so auth
     *  revocation still reaches it) until `until` settles. */
    holdAfterClose(until: Promise<void>): void {
        this.afterCloseHold = until;
    }

    async dispose(): Promise<void> {
        if (this.abortController.signal.aborted) return;
        this.abortController.abort();
        this.connections.unregister(this);
        this.retireSenderAfterHold();
        // Broadcast disconnect to peer instances (multi-instance session sync).
        // Adapter handles disabled case.
        const userId = this.outboundSender.getUserId();
        if (userId) {
            this.publishDisconnectBestEffort(userId);
        }
        await this.bag.dispose();
    }

    private retireSenderAfterHold(): void {
        const sender = this.outboundSender;
        const retire = () => {
            this.unindexSender(sender);
            // Defense in depth: drop any EventDistributor listener that a
            // component forgot to detach, so sender_callbacks can't leak it.
            releaseSender(sender);
        };
        if (!this.afterCloseHold) {
            retire();
            return;
        }
        void this.afterCloseHold.then(retire);
    }

    private publishDisconnectBestEffort(userId: string): void {
        void publishSession({kind: 'disconnect', userId}).catch((error) => {
            this.logger.debug(
                'disconnect session signal failed for %s: %s',
                userId,
                error instanceof Error ? error.message : String(error)
            );
        });
    }

    get pendingDisposables(): number {
        return this.bag.size;
    }
}
