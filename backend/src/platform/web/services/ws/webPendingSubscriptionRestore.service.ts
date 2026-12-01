// Post-boot one-shot store: subscriber filters captured at shutdown,
// keyed by the session-stream connectionId. When a client reconnects with
// the same connectionId, sessionStreamRegistry consumes its entry and
// reapplies the filter to the new socket.

import {Injectable} from '@nestjs/common';

import {ObservabilityRecorder} from '../../../observability/services/observabilityRecorder.service';

import type {SubscriberFilter} from './webSubscriberFilter.service';

interface PendingEntry {
    filter: SubscriberFilter;
    expiresAt: number;
}

export interface PendingFilterSeed {
    userId?: string;
    connectionId: string;
    eventTypes?: ReadonlyArray<string>;
    deviceIds?: ReadonlyArray<string>;
}

function pendingKey(userId: string | undefined, connectionId: string): string {
    return `${userId || 'anonymous'}:${connectionId}`;
}

function buildFilterFromSeed(seed: PendingFilterSeed): SubscriberFilter | null {
    const filter: SubscriberFilter = {};
    if (seed.eventTypes?.length) {
        filter.eventTypes = new Set(seed.eventTypes);
    }
    if (seed.deviceIds?.length) {
        filter.deviceIds = new Set(seed.deviceIds);
    }
    if (!filter.eventTypes && !filter.deviceIds) return null;
    return filter;
}

/** What PendingSubscriptionRestore offers its takers. */
export interface PendingSubscriptionRestoreContract
    extends Pick<
        PendingSubscriptionRestore,
        | 'loadPendingFilters'
        | 'consumePendingFilter'
        | 'sweepExpired'
        | 'pendingSize'
        | 'startPendingFilterSweep'
        | 'stopPendingFilterSweep'
        | 'resetPendingForTests'
    > {}

@Injectable()
export class PendingSubscriptionRestore
    implements PendingSubscriptionRestoreContract
{
    private readonly pending = new Map<string, PendingEntry>();

    private sweepTimer: NodeJS.Timeout | undefined;

    constructor(
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    loadPendingFilters(
        seeds: ReadonlyArray<PendingFilterSeed>,
        ttlMs: number,
        nowMs: number = Date.now()
    ): number {
        const sizeBefore = this.pending.size;
        const expiresAt = nowMs + ttlMs;
        for (const seed of seeds) {
            const filter = buildFilterFromSeed(seed);
            if (filter === null) continue;
            this.pending.set(pendingKey(seed.userId, seed.connectionId), {
                filter,
                expiresAt
            });
        }
        this.observabilityRecorder.setGauge(
            'session_pending_filter_restore',
            this.pending.size
        );
        return this.pending.size - sizeBefore;
    }

    consumePendingFilter(
        userId: string,
        connectionId: string,
        nowMs: number = Date.now()
    ): SubscriberFilter | undefined {
        const key = pendingKey(userId, connectionId);
        const entry = this.pending.get(key);
        if (!entry) return undefined;
        this.pending.delete(key);
        this.observabilityRecorder.setGauge(
            'session_pending_filter_restore',
            this.pending.size
        );
        if (entry.expiresAt < nowMs) {
            this.observabilityRecorder.incrementCounter(
                'session_pending_filter_expired'
            );
            return undefined;
        }
        this.observabilityRecorder.incrementCounter(
            'session_pending_filter_consumed'
        );
        return entry.filter;
    }

    sweepExpired(nowMs: number = Date.now()): number {
        let dropped = 0;
        for (const [cid, entry] of this.pending) {
            if (entry.expiresAt < nowMs) {
                this.pending.delete(cid);
                dropped++;
            }
        }
        if (dropped > 0) {
            this.observabilityRecorder.setGauge(
                'session_pending_filter_restore',
                this.pending.size
            );
            this.observabilityRecorder.incrementCounter(
                'session_pending_filter_sweep_dropped',
                dropped
            );
        }
        return dropped;
    }

    pendingSize(): number {
        return this.pending.size;
    }

    startPendingFilterSweep(intervalMs: number): void {
        if (this.sweepTimer !== undefined) return;
        this.sweepTimer = setInterval(() => this.sweepExpired(), intervalMs);
        this.sweepTimer.unref();
    }

    stopPendingFilterSweep(): void {
        if (this.sweepTimer === undefined) return;
        clearInterval(this.sweepTimer);
        this.sweepTimer = undefined;
    }

    resetPendingForTests(): void {
        this.pending.clear();
        this.stopPendingFilterSweep();
    }
}
