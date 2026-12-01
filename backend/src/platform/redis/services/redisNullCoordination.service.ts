import {
    Injectable,
    type OnModuleDestroy,
    type OnModuleInit
} from '@nestjs/common';

import {ObservabilityRecorder} from '../../observability/services/observabilityRecorder.service';
import {RATE_LIMITER_TTL_MS} from '../ports';
import {NullPortParts} from './redisNullParts.service';

import type {
    EventReplayCacheParams,
    EventReplayCachePort,
    EventReplayResult,
    KvStorePort,
    LeadershipFactory,
    RateLimiterPort,
    Reservation,
    ReservationPort
} from '../ports';

interface Bucket {
    tokens: number;
    updated: number;
}

interface NullSlot {
    count: number;
    expiresAt: number;
}

interface NullKvEntry {
    value: string;
    expiresAt: number | null;
}

/** What NullCoordinationPorts offers its takers. */
export interface NullCoordinationPortsContract
    extends Pick<
        NullCoordinationPorts,
        | 'nullLeadershipFactory'
        | 'nullRateLimiter'
        | 'nullReservation'
        | 'nullKv'
        | 'makeNullEventReplayCache'
    > {}

@Injectable()
export class NullCoordinationPorts
    implements NullCoordinationPortsContract, OnModuleInit, OnModuleDestroy
{
    readonly nullLeadershipFactory: LeadershipFactory = {
        // One process: every lease is held as soon as it starts.
        create: (opts) => {
            let started = false;
            return {
                async start() {
                    if (started) return;
                    started = true;
                    await opts.onAcquire?.();
                },
                async stop() {
                    started = false;
                },
                isLeader() {
                    return started;
                }
            };
        }
    };
    private readonly nullBuckets = new Map<string, Bucket>();
    readonly nullRateLimiter: RateLimiterPort = {
        // consume is the n=1 case of consumeMany — one home for the algorithm.
        consume: async (
            key: string,
            capacity: number,
            refillPerSec: number
        ): Promise<boolean> => {
            const result = await this.nullRateLimiter.consumeMany([
                {key, capacity, refillPerSec}
            ]);
            return result.allowed;
        },
        // Refill all, check all, then decrement all — a denial consumes nothing.
        consumeMany: async (buckets) => {
            const now = Date.now();
            const refilled = buckets.map((spec) =>
                this.refilledBucket(
                    spec.key,
                    spec.capacity,
                    spec.refillPerSec,
                    now
                )
            );
            const deniedIndex = refilled.findIndex((b) => b.tokens < 1);
            if (deniedIndex !== -1) return {allowed: false, deniedIndex};
            for (const b of refilled) b.tokens -= 1;
            return {allowed: true};
        }
    };
    private readonly nullSlots = new Map<string, NullSlot>();
    readonly nullReservation: ReservationPort = {
        reserve: async (
            key: string,
            capacity: number,
            ttlSec: number
        ): Promise<Reservation> => {
            const now = Date.now();
            const existing = this.nullSlots.get(key);
            const slot =
                existing && existing.expiresAt > now
                    ? existing
                    : {count: 0, expiresAt: now + ttlSec * 1000};
            if (slot.count >= capacity) {
                this.nullSlots.set(key, slot);
                return {ok: false, reason: 'at_capacity'};
            }
            slot.count += 1;
            this.nullSlots.set(key, slot);
            return {
                ok: true,
                release: async () => {
                    const cur = this.nullSlots.get(key);
                    if (!cur) return;
                    cur.count = Math.max(0, cur.count - 1);
                }
            };
        }
    };
    private refilledBucket(
        key: string,
        capacity: number,
        refillPerSec: number,
        now: number
    ): Bucket {
        let b = this.nullBuckets.get(key);
        if (!b) {
            b = {tokens: capacity, updated: now};
            this.nullBuckets.set(key, b);
            return b;
        }
        const dtSec = Math.max(0, now - b.updated) / 1000;
        b.tokens = Math.min(capacity, b.tokens + dtSec * refillPerSec);
        b.updated = now;
        return b;
    }
    // Drop idle buckets / expired reservations to keep the maps bounded.
    // An idle bucket equals a fresh full one, so dropping it is lossless.
    private sweepRateLimiterMaps(): void {
        const now = Date.now();
        for (const [key, bucket] of this.nullBuckets) {
            if (now - bucket.updated > RATE_LIMITER_TTL_MS)
                this.nullBuckets.delete(key);
        }
        for (const [key, slot] of this.nullSlots) {
            if (slot.expiresAt <= now) this.nullSlots.delete(key);
        }
    }
    private readonly nullKvStore = new Map<string, NullKvEntry>();
    readonly nullKv: KvStorePort = {
        get: async (key) => {
            const entry = this.nullKvStore.get(key);
            if (!entry) return null;
            if (this.nullKvExpired(entry, Date.now())) {
                this.nullKvStore.delete(key);
                return null;
            }
            return entry.value;
        },
        set: async (key, value, ttlSec) => {
            const expiresAt =
                ttlSec !== undefined ? Date.now() + ttlSec * 1000 : null;
            this.nullKvStore.set(key, {value, expiresAt});
        },
        setIfAbsent: async (key, value, ttlSec) => {
            const entry = this.nullKvStore.get(key);
            if (entry && !this.nullKvExpired(entry, Date.now())) return false;
            const expiresAt =
                ttlSec !== undefined ? Date.now() + ttlSec * 1000 : null;
            this.nullKvStore.set(key, {value, expiresAt});
            return true;
        },
        compareAndSet: async (key, expected, value, ttlSec) => {
            const entry = this.nullKvStore.get(key);
            if (!entry || this.nullKvExpired(entry, Date.now())) return false;
            if (entry.value !== expected) return false;
            const expiresAt =
                ttlSec !== undefined ? Date.now() + ttlSec * 1000 : null;
            this.nullKvStore.set(key, {value, expiresAt});
            return true;
        },
        compareAndDelete: async (key, expected) => {
            const entry = this.nullKvStore.get(key);
            if (!entry || this.nullKvExpired(entry, Date.now())) return false;
            if (entry.value !== expected) return false;
            this.nullKvStore.delete(key);
            return true;
        },
        delete: async (key) => {
            this.nullKvStore.delete(key);
        }
    };
    private nullKvExpired(entry: NullKvEntry, nowMs: number): boolean {
        return entry.expiresAt !== null && entry.expiresAt <= nowMs;
    }
    makeNullEventReplayCache<T>(): EventReplayCachePort<T> {
        return {
            get: async (
                _orgId: string,
                _params: EventReplayCacheParams,
                fetcher: () => Promise<EventReplayResult<T>>
            ): Promise<EventReplayResult<T>> => {
                this.observabilityRecorder.incrementCounter(
                    'event_replay_cache_bypassed_total'
                );
                return fetcher();
            }
        };
    }

    constructor(
        parts: NullPortParts,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {
        parts.register({
            nullLeadershipFactory: this.nullLeadershipFactory,
            nullRateLimiter: this.nullRateLimiter,
            nullReservation: this.nullReservation,
            nullKv: this.nullKv,
            makeNullEventReplayCache: this.makeNullEventReplayCache.bind(this)
        });
    }

    private sweepTimer: NodeJS.Timeout | undefined;

    onModuleInit(): void {
        this.sweepTimer = setInterval(
            this.sweepRateLimiterMaps.bind(this),
            RATE_LIMITER_TTL_MS
        );
        this.sweepTimer.unref();
    }

    onModuleDestroy(): void {
        clearInterval(this.sweepTimer);
        this.sweepTimer = undefined;
    }
}
