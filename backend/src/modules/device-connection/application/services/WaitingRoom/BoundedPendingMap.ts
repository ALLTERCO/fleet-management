import {incrementCounter} from '@platform/observability/Observability';
import {getLogger} from '@platform/shared/services/logging/logger';

import {CONN_METRIC} from '../../types/deviceConnectionMetrics.types';

import type {
    PendingEntry,
    PendingEvictionReason
} from '../../types/WaitingRoom/types';

interface Node {
    key: string;
    prev?: Node;
    next?: Node;
}

interface BoundedPendingMapOptions {
    max: number;
    ttlMs: number;
    sweepMs: number;
    onEvict?: (shellyID: string, reason: PendingEvictionReason) => void;
    now?: () => number;
}

export class BoundedPendingMap {
    private readonly logger = getLogger('waiting-room');
    private readonly max: number;
    private readonly ttlMs: number;
    private readonly onEvict?: (
        shellyID: string,
        reason: PendingEvictionReason
    ) => void;
    private readonly now: () => number;
    private readonly entries = new Map<string, PendingEntry>();
    private readonly nodes = new Map<string, Node>();
    private head?: Node;
    private tail?: Node;
    private sweepTimer?: ReturnType<typeof setInterval>;

    constructor(opts: BoundedPendingMapOptions) {
        this.max = Math.max(1, opts.max);
        this.ttlMs = Math.max(1, opts.ttlMs);
        this.onEvict = opts.onEvict;
        this.now = opts.now ?? Date.now;

        if (opts.sweepMs > 0) {
            this.sweepTimer = setInterval(
                () => this.sweepExpired(),
                opts.sweepMs
            );
            this.sweepTimer.unref?.();
        }
    }

    set(shellyID: string, entry: PendingEntry): void {
        const existing = this.entries.get(shellyID);
        const now = this.now();
        const nextEntry = {
            ...entry,
            touchedAt: now
        };

        if (existing) {
            // Replace like AWS/Azure IoT, but the old entry's onEvict must run to close its socket
            try {
                existing.onEvict();
            } catch (err) {
                // Must not throw through set, but never vanish either.
                this.logEvictFailure(shellyID, 'duplicate', err);
            }
            this.onEvict?.(shellyID, 'duplicate');
            this.entries.set(shellyID, nextEntry);
            this.touch(shellyID);
            return;
        }

        while (this.entries.size >= this.max) {
            const oldest = this.head?.key;
            if (!oldest) break;
            this.evict(oldest, 'lru');
        }

        this.entries.set(shellyID, nextEntry);
        this.append(shellyID);
    }

    get(shellyID: string): PendingEntry | undefined {
        const entry = this.entries.get(shellyID);
        if (!entry) return undefined;
        if (this.isExpired(entry)) {
            this.evict(shellyID, 'ttl');
            return undefined;
        }
        entry.touchedAt = this.now();
        this.touch(shellyID);
        return entry;
    }

    // Presence only: unlike get, it neither touches nor expires the entry.
    has(shellyID: string): boolean {
        return this.entries.has(shellyID);
    }

    // Read-only walk: neither touches nor expires an entry.
    values(): IterableIterator<PendingEntry> {
        return this.entries.values();
    }

    delete(shellyID: string): boolean {
        const existed = this.entries.delete(shellyID);
        if (existed) this.unlink(shellyID);
        return existed;
    }

    take(shellyID: string): PendingEntry | undefined {
        const entry = this.entries.get(shellyID);
        if (!entry) return undefined;
        this.entries.delete(shellyID);
        this.unlink(shellyID);
        return entry;
    }

    size(): number {
        return this.entries.size;
    }

    stop(): void {
        if (this.sweepTimer) {
            clearInterval(this.sweepTimer);
            this.sweepTimer = undefined;
        }
        this.entries.clear();
        this.nodes.clear();
        this.head = undefined;
        this.tail = undefined;
    }

    private sweepExpired(): void {
        const expired: string[] = [];
        for (const [key, entry] of this.entries) {
            if (this.isExpired(entry)) expired.push(key);
        }
        for (const key of expired) this.evict(key, 'ttl');
    }

    private isExpired(entry: PendingEntry): boolean {
        return this.now() - entry.touchedAt >= this.ttlMs;
    }

    private evict(shellyID: string, reason: PendingEvictionReason): void {
        const entry = this.entries.get(shellyID);
        if (!entry) return;
        this.entries.delete(shellyID);
        this.unlink(shellyID);
        try {
            // Eviction drops from queue and closes ws; it must not rewrite device config (denial does)
            entry.onEvict();
        } catch (err) {
            // Must not throw through add/list/sweep, but never vanish either.
            this.logEvictFailure(shellyID, reason, err);
        } finally {
            this.onEvict?.(shellyID, reason);
        }
    }

    private append(key: string): void {
        const node: Node = {key};
        this.nodes.set(key, node);
        if (!this.tail) {
            this.head = node;
            this.tail = node;
            return;
        }
        node.prev = this.tail;
        this.tail.next = node;
        this.tail = node;
    }

    private touch(key: string): void {
        const node = this.nodes.get(key);
        if (!node || node === this.tail) return;
        this.unlink(key);
        this.append(key);
    }

    private unlink(key: string): void {
        const node = this.nodes.get(key);
        if (!node) return;
        if (node.prev) node.prev.next = node.next;
        if (node.next) node.next.prev = node.prev;
        if (this.head === node) this.head = node.next;
        if (this.tail === node) this.tail = node.prev;
        this.nodes.delete(key);
    }

    private logEvictFailure(
        shellyID: string,
        reason: PendingEvictionReason | 'duplicate',
        err: unknown
    ): void {
        incrementCounter(CONN_METRIC.waitingRoomEvictCloseErrors);
        this.logger.warn(
            'pending evict close failed %s (%s)',
            shellyID,
            reason,
            {err}
        );
    }
}
