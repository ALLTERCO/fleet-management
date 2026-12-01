import {randomUUID} from 'node:crypto';

import {Injectable} from '@nestjs/common';

import {tuning} from '../../../config/tuning';
import * as Observability from '../../../observability/Observability';
import {getLogger} from '../../../shared/services/logging/logger';

import type {Caller} from '../../../rpc/Caller';

// Background re-check shape: spread by the jitter.
// A failing background check closes a socket only after this many in a row.
const RECHECK_ERRORS_BEFORE_CLOSE = 3;
// After a failed background check, wait this long before trying again.
const RECHECK_RETRY_MS = 60_000;
// Idle re-check lands between 1x and 1.5x the period so sockets never align.
const RECHECK_JITTER = 0.5;

/** What ConnectionRecheck offers the connection built on it. */
export interface ConnectionRecheckContract
    extends Pick<ConnectionRecheck, 'recheckDue' | 'recheck'> {}

/** The token and idle re-check state of one connection. */
@Injectable()
export abstract class ConnectionRecheck implements ConnectionRecheckContract {
    protected readonly logger = getLogger('connection-context');
    readonly connectionId: string = randomUUID();
    readonly connectedAt: number = Date.now();
    protected token: string | undefined;
    protected lastRefreshedAt = Date.now();
    protected tokenInvalidated = false;
    // Token end (ms), read once at login and on rotate; undefined = no expiry.
    protected expiresAtMs: number | undefined;
    protected nextRecheckAt = 0;
    protected recheckErrors = 0;
    protected retryNotBefore = 0;

    abstract ensureFreshSender(): Promise<Caller | null>;

    abstract endForReauth(reason: string): void;

    // Without an expiry only the idle re-check can end the socket.
    protected noteUnknownExpiry(): void {
        if (this.token && this.expiresAtMs === undefined) {
            Observability.incrementCounter('ws_token_expiry_unknown_total');
            this.logger.debug(
                'token expiry unknown for %s; idle re-check applies',
                this.connectionId
            );
        }
    }

    // Stale = zeroed #lastRefreshedAt; idle = nothing re-resolved for a period.

    recheckDue(now: number): boolean {
        if (!this.token || this.tokenInvalidated) return false;
        if (this.lastRefreshedAt === 0) return now >= this.retryNotBefore;
        return now >= this.nextRecheckAt;
    }

    protected scheduleRecheck(from: number): void {
        this.nextRecheckAt =
            from +
            tuning.ws.idleRecheckMs * (1 + Math.random() * RECHECK_JITTER);
    }

    async recheck(now: number): Promise<void> {
        const stale = this.lastRefreshedAt === 0;
        const lastResolved = this.lastRefreshedAt;
        if (!stale && now - lastResolved < tuning.ws.idleRecheckMs) {
            this.scheduleRecheck(lastResolved);
            return;
        }
        this.scheduleRecheck(now);
        Observability.incrementCounter('ws_idle_recheck_total');
        try {
            const fresh = await this.ensureFreshSender();
            this.recheckErrors = 0;
            if (fresh === null) this.endForReauth('Session ended');
        } catch (error) {
            Observability.incrementCounter('ws_idle_recheck_errors');
            this.recheckErrors += 1;
            this.retryNotBefore = now + RECHECK_RETRY_MS;
            this.logger.warn(
                'background session re-check failed (%d in a row): %s',
                this.recheckErrors,
                error instanceof Error ? error.message : String(error)
            );
            if (this.recheckErrors >= RECHECK_ERRORS_BEFORE_CLOSE) {
                this.endForReauth('Session re-check failed');
            }
        }
    }
}
