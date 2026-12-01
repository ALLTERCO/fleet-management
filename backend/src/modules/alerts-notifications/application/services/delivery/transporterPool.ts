// Bounded LRU + TTL cache for nodemailer transporters. Reusing a
// transporter across sends lets nodemailer cache its XOAUTH2 access
// token and avoids TCP/TLS churn. Bypassed when FM_SMTP_POOL_MAX=0.

import {Injectable} from '@nestjs/common';

import {envInt} from '../../../../../platform/config/envReader';
import {bestEffortSync} from '../../../../../platform/shared/services/fireAndForget';

const MAX_ENTRIES = envInt('FM_SMTP_POOL_MAX', 50, 0);
const TTL_MS = envInt('FM_SMTP_POOL_TTL_MS', 10 * 60_000, 1_000);

interface Closable {
    close(): void;
}

interface Entry<T extends Closable> {
    value: T;
    expiresAt: number;
}

function now(): number {
    return Date.now();
}

/** What TransporterPool offers its takers. */
export interface TransporterPoolContract
    extends Pick<
        TransporterPool,
        | 'getOrCreateTransporter'
        | 'invalidateTransporter'
        | 'drainTransporterPool'
        | 'poolSizeForTests'
    > {}

@Injectable()
export class TransporterPool implements TransporterPoolContract {
    private readonly pool = new Map<string, Entry<Closable>>();

    private evictExpired(): void {
        const t = now();
        for (const [key, e] of this.pool) {
            if (e.expiresAt <= t) {
                bestEffortSync('smtp.transporter.close.evict-expired', () =>
                    e.value.close()
                );
                this.pool.delete(key);
            }
        }
    }

    private evictOldestIfFull(): void {
        while (this.pool.size >= MAX_ENTRIES) {
            const oldestKey = this.pool.keys().next().value;
            if (oldestKey === undefined) return;
            const e = this.pool.get(oldestKey);
            if (e) {
                bestEffortSync('smtp.transporter.close.evict-oldest', () =>
                    e.value.close()
                );
            }
            this.pool.delete(oldestKey);
        }
    }

    getOrCreateTransporter<T extends Closable>(
        key: string,
        factory: () => T
    ): T {
        if (MAX_ENTRIES === 0) return factory();
        this.evictExpired();
        const hit = this.pool.get(key);
        if (hit) {
            // Refresh LRU position + TTL on use.
            this.pool.delete(key);
            hit.expiresAt = now() + TTL_MS;
            this.pool.set(key, hit);
            return hit.value as T;
        }
        this.evictOldestIfFull();
        const value = factory();
        this.pool.set(key, {value, expiresAt: now() + TTL_MS});
        return value;
    }

    /** Drop an entry and close it. Call after an auth/connection error
     *  so the next send builds a fresh transporter. */
    invalidateTransporter(key: string): void {
        const e = this.pool.get(key);
        if (!e) return;
        this.pool.delete(key);
        bestEffortSync('smtp.transporter.close.invalidate', () =>
            e.value.close()
        );
    }

    /** Close + drop everything. Used by tests and shutdown. */
    drainTransporterPool(): void {
        for (const [, e] of this.pool) {
            bestEffortSync('smtp.transporter.close.drain', () =>
                e.value.close()
            );
        }
        this.pool.clear();
    }

    poolSizeForTests(): number {
        return this.pool.size;
    }
}
