// Typed wrapper over ioredis XADD/XREADGROUP/XACK/XTRIM/XLEN/PEXPIRE.

import {tuning} from '../config/tuning';
import * as Observability from '../observability/Observability';
import {getLogger} from '../shared/services/logging/logger';
import {
    countRedisCommandError,
    isRedisWriteBackpressureError,
    runWithRedisWriteCapacity
} from './services/redisCommandBackpressure.service';

import type {Redis} from 'ioredis';

export interface AppendOptions {
    /** Approx MAXLEN trim — uses XADD MAXLEN ~. */
    maxlen?: number;
    /** TTL on the stream key, refreshed on every append. */
    ttlMs?: number;
    /** Pre-flight gate. Returning false skips XADD + bumps `fm_xadd_rate_limited_total`. */
    rateCheck?: () => Promise<boolean>;
    /** Short label for the rate-limit counter; defaults to the stream key. */
    rateLabel?: string;
}

export interface RedisStreamOptions {
    /** Bound pending ioredis writes. 0 disables write backpressure. */
    maxPendingWrites?: number;
    /** Count the bytes the stream holds; required by byte-budget appends. */
    byteLedger?: ByteLedgerKeys;
    organizationFenceKey?: string;
}

export interface ByteLedgerKeys {
    /** Hash: entry id -> bytes accounted for that entry. */
    ledgerKey: string;
    /** String: bytes of every entry plus every shared value. */
    bytesKey: string;
    /** Hash of values many entries refer to, stored and counted once. */
    sharedKey: string;
}

export interface ByteBudgetAppendOptions extends Omit<AppendOptions, 'maxlen'> {
    /** Refuse the append when the accounted bytes would pass this budget. */
    budgetBytes: number;
    /** Refuse the append when the stream would hold more entries. 0 = none. */
    cap: number;
    /** A value the entries refer to, stored once in the shared hash. */
    shared?: {field: string; value: string};
}

/** Entries admitted whole or refused whole, with the value they refer to. */
export interface ByteBudgetGroup {
    entries: ReadonlyArray<Record<string, string>>;
    shared?: {field: string; value: string};
}

export type ByteBudgetGroupOptions = Omit<ByteBudgetAppendOptions, 'shared'>;

export interface CappedAppendOptions extends Omit<AppendOptions, 'maxlen'> {
    /** Refuse the append when XLEN is already at this cap. Never trims. */
    cap: number;
}

export interface HighWaterMark {
    /** Redis hash key that owns the durable progress markers. */
    key: string;
    /** Hash field for one independently ordered producer lane. */
    field: string;
    /** Monotonic progress value. Lower retries never move it backwards. */
    value: number;
}

export interface TrimmingAppendOptions extends Omit<AppendOptions, 'maxlen'> {
    /** Keep at most this many entries, trimming the oldest entries exactly. */
    maxlen: number;
    /** Also trim entries older than this, by the new entry's id time (XTRIM MINID). */
    windowMs?: number;
}

export interface TrimmingAppendResult {
    id: string;
    length: number;
    trimmed: number;
}

const ACK_AND_DELETE_LUA = `
local acked = redis.call('XACK', KEYS[1], ARGV[1], unpack(ARGV, 2))
redis.call('XDEL', KEYS[1], unpack(ARGV, 2))
return acked
`;

export interface ReadGroupOptions {
    /** Consumer group name. */
    group: string;
    /** Consumer name within the group. */
    consumer: string;
    /** Max entries per read. */
    count: number;
    /** Block ms (0 = no block). */
    blockMs: number;
}

export interface StreamEntry {
    id: string;
    fields: Record<string, string>;
}

export interface PendingPage {
    entries: StreamEntry[];
    /** Pending ids whose payload was deleted or trimmed (nil from Redis). */
    gapIds: string[];
    nextId: string;
    done: boolean;
}

export interface StreamPendingSummary {
    count: number;
    oldestId: string | null;
    newestId: string | null;
}

export class RedisStream {
    readonly #logger = getLogger('redis-stream');
    readonly #client: Redis;
    readonly #key: string;
    readonly #maxPendingWrites: number;
    readonly #byteLedger: ByteLedgerKeys | undefined;
    readonly #organizationFenceKey: string | undefined;

    constructor(client: Redis, key: string, opts: RedisStreamOptions = {}) {
        this.#client = client;
        this.#key = key;
        this.#maxPendingWrites = opts.maxPendingWrites ?? 0;
        this.#byteLedger = opts.byteLedger;
        this.#organizationFenceKey = opts.organizationFenceKey;
    }

    get key(): string {
        return this.#key;
    }

    #runAppend<T>(
        opts: AppendOptions,
        append: () => Promise<T>
    ): Promise<T | null> {
        return runWithRedisWriteCapacity(
            this.#client,
            this.#maxPendingWrites,
            opts.rateLabel ?? 'stream',
            async () => {
                if (!opts.rateCheck || (await opts.rateCheck())) {
                    return append();
                }
                Observability.incrementLabeledCounter(
                    'xadd_rate_limited_total',
                    {
                        stream: opts.rateLabel ?? this.#key
                    }
                );
                return null;
            }
        );
    }

    #flattenFields(fields: Record<string, string>): string[] {
        if (!this.#organizationFenceKey) return Object.entries(fields).flat();
        const organizations = streamEntryOrganizations(fields);
        if (!organizations.length)
            throw new Error('organization_stream_origin_required');
        return Object.entries({
            ...fields,
            _organizationOrigins: JSON.stringify(organizations)
        }).flat();
    }

    #appendEval(
        script: string,
        keyCount: number,
        ...args: string[]
    ): Promise<unknown> {
        if (!this.#organizationFenceKey)
            return this.#client.eval(script, keyCount, ...args);
        const organizations = new Set<string>();
        for (let i = keyCount; i < args.length - 1; i++) {
            if (args[i] === '_organizationOrigins') {
                for (const organization of JSON.parse(args[i + 1]) as string[])
                    organizations.add(organization);
            }
        }
        if (!organizations.size)
            throw new Error('organization_stream_origin_required');
        return this.#client.eval(
            ORGANIZATION_APPEND_GATE_LUA + script,
            keyCount + 1,
            ...args.slice(0, keyCount),
            this.#organizationFenceKey,
            ...args.slice(keyCount),
            JSON.stringify([...organizations])
        );
    }

    async append(
        fields: Record<string, string>,
        opts: AppendOptions = {}
    ): Promise<string | null> {
        const flat = this.#flattenFields(fields);
        try {
            return await this.#runAppend(opts, async () => {
                const id = (await this.#appendEval(
                    PLAIN_XADD_LUA,
                    1,
                    this.#key,
                    String(opts.maxlen ?? 0),
                    ...flat
                )) as string;
                if (opts.ttlMs) await this.#refreshTtl(opts.ttlMs);
                return id;
            });
        } catch (err) {
            // Backpressure is already counted by the capacity gate, and every
            // caller swallows it. Logging it here defeated that: a log line is
            // itself appended to the ws stream, so one shed event logged, that
            // log sheds, and it never stops.
            if (isRedisWriteBackpressureError(err)) throw err;
            countRedisCommandError('append', err);
            this.#logger.warn('xadd failed key=%s', this.#key, {err});
            throw err;
        }
    }

    /**
     * Lossless bounded append. The XLEN check and XADD execute in one Redis
     * script, so concurrent producers cannot all race through the final slot.
     * At capacity this returns null and leaves every existing entry intact.
     * A ttlMs of 0 also clears any expiry already on the key, so queued work
     * cannot expire with it.
     */
    async appendIfBelowCap(
        fields: Record<string, string>,
        opts: CappedAppendOptions
    ): Promise<string | null> {
        const flat = this.#flattenFields(fields);
        try {
            const result = await this.#runAppend(opts, () =>
                this.#appendEval(
                    CAPPED_XADD_LUA,
                    1,
                    this.#key,
                    String(opts.cap),
                    String(opts.ttlMs ?? 0),
                    ...flat
                )
            );
            return result === false || result === null ? null : String(result);
        } catch (err) {
            countRedisCommandError('appendIfBelowCap', err);
            this.#logger.warn('capped xadd failed key=%s', this.#key, {err});
            throw err;
        }
    }

    /**
     * Several capped appends in one script and one round trip, one entry
     * each, in order; once the cap is reached the rest are refused.
     * Returns each new id, or null where refused.
     */
    async appendEachIfBelowCap(
        entries: ReadonlyArray<Record<string, string>>,
        opts: CappedAppendOptions
    ): Promise<Array<string | null>> {
        const args = entries.flatMap((fields) => {
            const flat = this.#flattenFields(fields);
            return [String(flat.length), ...flat];
        });
        try {
            const result = await this.#runAppend(opts, () =>
                this.#appendEval(
                    CAPPED_XADD_EACH_LUA,
                    1,
                    this.#key,
                    String(opts.cap),
                    String(opts.ttlMs ?? 0),
                    String(entries.length),
                    ...args
                )
            );
            return entries.map((_, i) => {
                const id = Array.isArray(result) ? result[i] : null;
                return id === null || id === undefined ? null : String(id);
            });
        } catch (err) {
            countRedisCommandError('appendEachIfBelowCap', err);
            this.#logger.warn('capped xadd failed key=%s', this.#key, {err});
            throw err;
        }
    }

    /**
     * Lossless bounded append with durable producer progress. The stream entry
     * and its monotonic high-water mark change in one Redis script.
     */
    async appendIfBelowCapAndAdvanceHighWater(
        fields: Record<string, string>,
        opts: CappedAppendOptions & {highWater: HighWaterMark}
    ): Promise<string | null> {
        const flat = this.#flattenFields(fields);
        try {
            const result = await this.#runAppend(opts, () =>
                this.#appendEval(
                    CAPPED_XADD_AND_HIGH_WATER_LUA,
                    2,
                    this.#key,
                    opts.highWater.key,
                    String(opts.cap),
                    String(opts.ttlMs ?? 0),
                    opts.highWater.field,
                    String(opts.highWater.value),
                    ...flat
                )
            );
            return result === false || result === null ? null : String(result);
        } catch (err) {
            countRedisCommandError('appendIfBelowCapAndAdvanceHighWater', err);
            this.#logger.warn(
                'capped xadd with high-water failed key=%s',
                this.#key,
                {err}
            );
            throw err;
        }
    }

    /**
     * Lossless append bounded in bytes. The budget check, every XADD, the
     * per-entry ledger and the byte total change in one Redis script, so
     * concurrent producers can never pass the budget together. All entries
     * are admitted or none. Returns the new ids, or null when refused.
     */
    async appendWithinByteBudget(
        entries: ReadonlyArray<Record<string, string>>,
        opts: ByteBudgetAppendOptions
    ): Promise<string[] | null> {
        const [ids] = await this.appendGroupsWithinByteBudget(
            [{entries, shared: opts.shared}],
            opts
        );
        return ids;
    }

    /**
     * Several byte-budget appends in one script and one round trip. Groups
     * are taken in order, each admitted whole or refused whole exactly as if
     * appended one by one, so a refused group does not refuse the next.
     * Returns each group's new ids, or null where it was refused.
     */
    async appendGroupsWithinByteBudget(
        groups: ReadonlyArray<ByteBudgetGroup>,
        opts: ByteBudgetGroupOptions
    ): Promise<Array<string[] | null>> {
        const ledger = this.#requireByteLedger();
        const args = [
            String(opts.budgetBytes),
            String(opts.cap),
            String(opts.ttlMs ?? 0),
            String(groups.length),
            ...groups.flatMap((group) => [
                group.shared?.field ?? '',
                group.shared?.value ?? '',
                String(group.entries.length),
                ...group.entries.flatMap((fields) => {
                    const flat = this.#flattenFields(fields);
                    return [String(flat.length), ...flat];
                })
            ])
        ];
        try {
            const result = await this.#runAppend(opts, () =>
                this.#appendEval(
                    BYTE_BUDGET_XADD_LUA,
                    4,
                    this.#key,
                    ledger.ledgerKey,
                    ledger.bytesKey,
                    ledger.sharedKey,
                    ...args
                )
            );
            return groups.map((_, i) => {
                const ids = Array.isArray(result) ? result[i] : null;
                return Array.isArray(ids) ? ids.map(String) : null;
            });
        } catch (err) {
            countRedisCommandError('appendGroupsWithinByteBudget', err);
            this.#logger.warn('byte-budget xadd failed key=%s', this.#key, {
                err
            });
            throw err;
        }
    }

    /** Bytes the ledger accounts for: entries plus shared values. */
    async accountedBytes(): Promise<number> {
        const raw = await this.#client.get(this.#requireByteLedger().bytesKey);
        return raw === null ? 0 : Number(raw);
    }

    /** Values from the shared hash, in field order; null when absent. */
    async sharedValues(
        fields: readonly string[]
    ): Promise<Array<string | null>> {
        if (fields.length === 0) return [];
        return this.#client.hmget(
            this.#requireByteLedger().sharedKey,
            ...fields
        );
    }

    #requireByteLedger(): ByteLedgerKeys {
        if (!this.#byteLedger) {
            throw new Error(`stream ${this.#key} has no byte ledger`);
        }
        return this.#byteLedger;
    }

    /**
     * Bounded telemetry append. XADD, XLEN and trim accounting execute in one
     * Redis script, so `trimmed` is exact even with concurrent producers.
     */
    async appendAndCountTrim(
        fields: Record<string, string>,
        opts: TrimmingAppendOptions
    ): Promise<TrimmingAppendResult | null> {
        const flat = this.#flattenFields(fields);
        try {
            const result = await this.#runAppend(opts, () =>
                this.#appendEval(
                    TRACKED_TRIMMING_XADD_LUA,
                    1,
                    this.#key,
                    String(opts.maxlen),
                    String(opts.ttlMs ?? 0),
                    String(opts.windowMs ?? 0),
                    ...flat
                )
            );
            if (!Array.isArray(result) || result.length !== 3) {
                throw new Error(
                    'tracked trimming XADD returned invalid result'
                );
            }
            return {
                id: String(result[0]),
                length: Number(result[1]),
                trimmed: Number(result[2])
            };
        } catch (err) {
            countRedisCommandError('appendAndCountTrim', err);
            this.#logger.warn(
                'tracked trimming xadd failed key=%s',
                this.#key,
                {
                    err
                }
            );
            throw err;
        }
    }

    /** Slide the key TTL forward — keeps a stream alive while its owner is
     *  connected. Best-effort: a failure must not throw (same as append). */
    async touch(ttlMs: number): Promise<void> {
        await this.#refreshTtl(ttlMs);
    }

    async #refreshTtl(ttlMs: number): Promise<void> {
        try {
            await this.#client.pexpire(this.#key, ttlMs);
        } catch (err) {
            countRedisCommandError('refreshTtl', err);
            this.#logger.warn('pexpire failed key=%s', this.#key, {err});
        }
    }

    /** Idempotent — succeeds if group already exists. */
    async ensureGroup(group: string, startId = '$'): Promise<void> {
        try {
            await this.#client.xgroup(
                'CREATE',
                this.#key,
                group,
                startId,
                'MKSTREAM'
            );
        } catch (err: any) {
            if (String(err?.message ?? err).includes('BUSYGROUP')) return;
            // Redis at maxmemory refuses XGROUP CREATE before it looks at the
            // stream, even for an existing group; reading the group still works.
            if (await this.#hasGroup(group)) return;
            countRedisCommandError('ensureGroup', err);
            throw err;
        }
    }

    async #hasGroup(group: string): Promise<boolean> {
        try {
            const groups = (await this.#client.xinfo(
                'GROUPS',
                this.#key
            )) as unknown[];
            return groups.some((info) => groupInfoName(info) === group);
        } catch {
            return false;
        }
    }

    async setGroupId(group: string, streamId: string): Promise<void> {
        try {
            await this.#client.xgroup('SETID', this.#key, group, streamId);
        } catch (err) {
            countRedisCommandError('setGroupId', err);
            this.#logger.warn('xgroup setid failed key=%s', this.#key, {err});
            throw err;
        }
    }

    async rangeAfter(streamId: string, count = 100): Promise<StreamEntry[]> {
        try {
            const reply = await this.#client.xrange(
                this.#key,
                `(${streamId}`,
                '+',
                'COUNT',
                count
            );
            return decodeRangeReply(reply);
        } catch (err) {
            countRedisCommandError('rangeAfter', err);
            this.#logger.warn('xrange failed key=%s', this.#key, {err});
            throw err;
        }
    }

    async rangeFromStart(count = 100): Promise<StreamEntry[]> {
        try {
            const reply = await this.#client.xrange(
                this.#key,
                '-',
                '+',
                'COUNT',
                count
            );
            return decodeRangeReply(reply);
        } catch (err) {
            countRedisCommandError('rangeFromStart', err);
            this.#logger.warn('xrange from start failed key=%s', this.#key, {
                err
            });
            throw err;
        }
    }

    async deleteEntries(ids: readonly string[]): Promise<number> {
        if (ids.length === 0) return 0;
        try {
            return await this.#client.xdel(this.#key, ...ids);
        } catch (err) {
            countRedisCommandError('deleteEntries', err);
            this.#logger.warn(
                'xdel failed key=%s count=%d',
                this.#key,
                ids.length,
                {
                    err
                }
            );
            throw err;
        }
    }

    /** Read one page of this consumer's pending (un-acked) entries after
     *  `startId`. Used at session resume to replay entries delivered to us
     *  before a crash / disconnect that didn't get acked. */
    async readPending(
        group: string,
        consumer: string,
        count = 100,
        startId = '0'
    ): Promise<PendingPage> {
        try {
            const reply = await this.#client.xreadgroup(
                'GROUP',
                group,
                consumer,
                'COUNT',
                String(count),
                'STREAMS',
                this.#key,
                startId
            );
            return decodePendingReply(reply, startId, count);
        } catch (err) {
            countRedisCommandError('readPending', err);
            this.#logger.warn('xreadgroup pending failed key=%s', this.#key, {
                err
            });
            throw err;
        }
    }

    async readGroup(opts: ReadGroupOptions): Promise<StreamEntry[]> {
        try {
            const reply = await this.#client.xreadgroup(
                'GROUP',
                opts.group,
                opts.consumer,
                'COUNT',
                String(opts.count),
                'BLOCK',
                String(opts.blockMs),
                'STREAMS',
                this.#key,
                '>'
            );
            return decodeReadReply(reply);
        } catch (err) {
            countRedisCommandError('readGroup', err);
            this.#logger.warn('xreadgroup failed key=%s', this.#key, {err});
            throw err;
        }
    }

    async ack(group: string, ids: string[]): Promise<void> {
        if (ids.length === 0) return;
        try {
            await this.#client.xack(this.#key, group, ...ids);
        } catch (err) {
            countRedisCommandError('ack', err);
            this.#logger.warn('xack failed key=%s', this.#key, {err});
            throw err;
        }
    }

    /**
     * Atomically acknowledge and remove entries for a single-consumer-group
     * work queue. EM-sync uses a hard XLEN cap, so retaining successful,
     * acknowledged entries would eventually fill that cap forever.
     */
    async ackAndDelete(group: string, ids: string[]): Promise<void> {
        if (ids.length === 0) return;
        const ledger = this.#byteLedger;
        try {
            if (ledger) {
                await this.#client.eval(
                    LEDGER_ACK_AND_DELETE_LUA,
                    4,
                    this.#key,
                    ledger.ledgerKey,
                    ledger.bytesKey,
                    ledger.sharedKey,
                    group,
                    ...ids
                );
                return;
            }
            await this.#client.eval(
                ACK_AND_DELETE_LUA,
                1,
                this.#key,
                group,
                ...ids
            );
        } catch (err) {
            countRedisCommandError('ackAndDelete', err);
            this.#logger.warn(
                'atomic xack+xdel failed key=%s count=%d',
                this.#key,
                ids.length,
                {err}
            );
            throw err;
        }
    }

    async length(): Promise<number> {
        return (await this.#client.xlen(this.#key)) ?? 0;
    }

    async pendingSummary(group: string): Promise<StreamPendingSummary> {
        try {
            const reply = await (this.#client as Redis).call(
                'XPENDING',
                this.#key,
                group
            );
            if (!Array.isArray(reply)) {
                return {count: 0, oldestId: null, newestId: null};
            }
            return {
                count: Number(reply[0]) || 0,
                oldestId: typeof reply[1] === 'string' ? reply[1] : null,
                newestId: typeof reply[2] === 'string' ? reply[2] : null
            };
        } catch (err) {
            if (isNoGroupError(err)) {
                return {count: 0, oldestId: null, newestId: null};
            }
            countRedisCommandError('pendingSummary', err);
            this.#logger.warn('xpending summary failed key=%s', this.#key, {
                err
            });
            return {count: 0, oldestId: null, newestId: null};
        }
    }

    /** Returns ms-resolution age of the oldest entry, or null if empty. */
    async oldestAgeMs(): Promise<number | null> {
        const id = await this.oldestId();
        if (!id) return null;
        const ms = Number(id.split('-')[0]);
        if (!Number.isFinite(ms)) return null;
        return Date.now() - ms;
    }

    async oldestId(): Promise<string | null> {
        const first = await this.#client.xrange(
            this.#key,
            '-',
            '+',
            'COUNT',
            1
        );
        const head = (first as unknown as Array<[string, string[]]>)[0];
        return head?.[0] ?? null;
    }

    async delete(): Promise<void> {
        await this.#client.del(this.#key);
    }

    /** XPENDING summary for a specific set of ids. Returns delivery count
     *  per id; missing entries are no longer pending. Used to detect
     *  poison entries before they loop forever via autoclaim. */
    async pendingDeliveryCounts(
        group: string,
        ids: string[]
    ): Promise<Map<string, number>> {
        const counts = new Map<string, number>();
        if (ids.length === 0) return counts;
        try {
            // Use '-' and '+' as the range so we capture every pending
            // entry; the local `wanted` Set filters down. Numeric range
            // on stream ids would need ms+seq parsing — lex sort would
            // misorder '1500-10' before '1500-5'.
            const reply = await (this.#client as Redis).call(
                'XPENDING',
                this.#key,
                group,
                '-',
                '+',
                String(ids.length)
            );
            if (!Array.isArray(reply)) return counts;
            const wanted = new Set(ids);
            for (const entry of reply as Array<
                [string, string, number, number] | null
            >) {
                if (!entry) continue;
                const [id, , , deliveryCount] = entry;
                if (wanted.has(id)) {
                    counts.set(id, Number(deliveryCount) || 0);
                }
            }
        } catch (err) {
            countRedisCommandError('pendingDeliveryCounts', err);
            this.#logger.warn('xpending lookup failed key=%s', this.#key, {
                err
            });
        }
        return counts;
    }

    async purgeOrganization(
        scope: {
            organizationId: string;
            deviceIds: readonly number[];
            externalIds: readonly string[];
        } & RedisCleanupCheckpoint,
        requireOrigin = false
    ): Promise<void> {
        let after = '-';
        for (;;) {
            await assertRedisCleanup(scope);
            const page = await this.#client.xrange(
                this.#key,
                after,
                '+',
                'COUNT',
                100
            );
            await assertRedisCleanup(scope);
            if (!page.length) {
                if (this.#byteLedger) await this.#pruneSharedKeysets(scope);
                return;
            }
            for (const [id, flat] of page) {
                await assertRedisCleanup(scope);
                const fields = decodeFields(flat);
                if (requireOrigin && !fields.organizationId)
                    throw new Error(
                        'organization_redis_legacy_ownership_ambiguous'
                    );
                const replacement = removeOrganizationStreamFields(
                    fields,
                    scope
                );
                if (replacement === fields) continue;
                const ledger = this.#byteLedger;
                await assertRedisCleanup(scope);
                const changed = await this.#client.eval(
                    PURGE_ORGANIZATION_ENTRY_LUA,
                    4,
                    this.#key,
                    ledger?.ledgerKey ?? '',
                    ledger?.bytesKey ?? '',
                    ledger?.sharedKey ?? '',
                    id,
                    JSON.stringify(flat),
                    JSON.stringify(
                        replacement ? Object.entries(replacement).flat() : []
                    )
                );
                if (changed !== 1 && changed !== 0)
                    throw new Error('organization_stream_purge_conflict');
            }
            after = `(${page[page.length - 1][0]}`;
        }
    }

    async #pruneSharedKeysets(scope: RedisCleanupCheckpoint): Promise<void> {
        const ledger = this.#requireByteLedger();
        let cursor = '0';
        do {
            await assertRedisCleanup(scope);
            cursor = String(
                await this.#client.eval(
                    PRUNE_SHARED_KEYSETS_LUA,
                    3,
                    this.#key,
                    ledger.sharedKey,
                    ledger.bytesKey,
                    cursor
                )
            );
        } while (cursor !== '0');
    }

    /** Reclaim entries idle longer than minIdleMs back to `consumer`.
     *  Wraps XAUTOCLAIM (Redis 6.2+). Caller treats reclaimed entries
     *  the same as fresh ones — they replay the original payload. */
    async autoclaim(
        group: string,
        consumer: string,
        minIdleMs: number,
        count: number
    ): Promise<StreamEntry[]> {
        try {
            // XAUTOCLAIM <key> <group> <consumer> <min-idle-ms> <start-id> COUNT <n>
            const reply = await (this.#client as Redis).call(
                'XAUTOCLAIM',
                this.#key,
                group,
                consumer,
                String(minIdleMs),
                '0-0',
                'COUNT',
                String(count)
            );
            const {entries, gaps} = decodeAutoclaimReply(reply);
            if (gaps > 0) {
                Observability.incrementLabeledCounter(
                    'redis_stream_autoclaim_gaps_total',
                    {stream: this.#key},
                    gaps
                );
                this.#logger.warn(
                    'xautoclaim found %d pending entries already trimmed or deleted key=%s',
                    gaps,
                    this.#key
                );
            }
            return entries;
        } catch (err) {
            countRedisCommandError('autoclaim', err);
            this.#logger.warn('xautoclaim failed key=%s', this.#key, {err});
            return [];
        }
    }
}

const CAPPED_XADD_LUA = `
local cap = tonumber(ARGV[1])
local ttl = tonumber(ARGV[2])
if ttl <= 0 then
  redis.call('PERSIST', KEYS[1])
end
if cap > 0 and redis.call('XLEN', KEYS[1]) >= cap then
  return false
end
local args = {'*'}
for i = 3, #ARGV do
  args[#args + 1] = ARGV[i]
end
local id = redis.call('XADD', KEYS[1], unpack(args))
if ttl > 0 then
  redis.call('PEXPIRE', KEYS[1], ttl)
end
return id
`;

const CAPPED_XADD_EACH_LUA = `
local cap = tonumber(ARGV[1])
local ttl = tonumber(ARGV[2])
local len = redis.call('XLEN', KEYS[1])
local added = false
local results = {}
local pos = 4
for e = 1, tonumber(ARGV[3]) do
  local n = tonumber(ARGV[pos])
  local fields = {'*'}
  for j = 1, n do
    fields[#fields + 1] = ARGV[pos + j]
  end
  pos = pos + n + 1
  if cap > 0 and len >= cap then
    results[e] = false
  else
    results[e] = redis.call('XADD', KEYS[1], unpack(fields))
    len = len + 1
    added = true
  end
end
if added and ttl > 0 then
  redis.call('PEXPIRE', KEYS[1], ttl)
end
return results
`;

const CAPPED_XADD_AND_HIGH_WATER_LUA = `
local cap = tonumber(ARGV[1])
if cap > 0 and redis.call('XLEN', KEYS[1]) >= cap then
  return false
end
local accepted = tonumber(ARGV[4])
if accepted == nil then
  return redis.error_reply('high-water value must be numeric')
end
local previous_raw = redis.call('HGET', KEYS[2], ARGV[3])
local previous = nil
if previous_raw then
  previous = tonumber(previous_raw)
  if previous == nil then
    return redis.error_reply('stored high-water value must be numeric')
  end
end
local args = {'*'}
for i = 5, #ARGV do
  args[#args + 1] = ARGV[i]
end
local id = redis.call('XADD', KEYS[1], unpack(args))
if previous == nil or accepted > previous then
  redis.call('HSET', KEYS[2], ARGV[3], ARGV[4])
end
local ttl = tonumber(ARGV[2])
if ttl > 0 then
  redis.call('PEXPIRE', KEYS[1], ttl)
  redis.call('PEXPIRE', KEYS[2], ttl)
end
return id
`;

// KEYS: stream, ledger hash, byte total, shared hash. ARGV: budget, cap, ttl,
// shared field, shared value, entry count, then per entry its field count and
// field/value pairs. An empty stream owns no bytes, so its ledger restarts.
// Groups in order; each is checked against the budget and the entry cap as
// the stream stands after the groups before it, and kept whole or refused
// whole. A refused group is a nil in the reply.
const BYTE_BUDGET_XADD_LUA = `
local budget = tonumber(ARGV[1])
local cap = tonumber(ARGV[2])
local ttl = tonumber(ARGV[3])
local groups = tonumber(ARGV[4])
local len = redis.call('XLEN', KEYS[1])
if len == 0 then
  redis.call('DEL', KEYS[2], KEYS[3], KEYS[4])
end
local used = tonumber(redis.call('GET', KEYS[3]) or '0')
local added = 0
local results = {}
local pos = 5
for g = 1, groups do
  local shared_field = ARGV[pos]
  local shared_value = ARGV[pos + 1]
  local count = tonumber(ARGV[pos + 2])
  pos = pos + 3
  local entries = {}
  local need = 0
  for i = 1, count do
    local n = tonumber(ARGV[pos])
    pos = pos + 1
    local fields = {'*'}
    local size = 0
    for j = 1, n do
      fields[#fields + 1] = ARGV[pos]
      size = size + #ARGV[pos]
      pos = pos + 1
    end
    entries[i] = {fields, size}
    need = need + size
  end
  local shared_new = shared_field ~= '' and redis.call('HEXISTS', KEYS[4], shared_field) == 0
  if shared_new then
    need = need + #shared_field + #shared_value
  end
  if (cap > 0 and len + count > cap) or used + need > budget then
    results[g] = false
  else
    if shared_new then
      redis.call('HSET', KEYS[4], shared_field, shared_value)
    end
    local ids = {}
    for i = 1, count do
      local id = redis.call('XADD', KEYS[1], unpack(entries[i][1]))
      redis.call('HSET', KEYS[2], id, entries[i][2])
      ids[i] = id
    end
    len = len + count
    used = used + need
    added = added + need
    results[g] = ids
  end
end
if added > 0 then
  redis.call('INCRBY', KEYS[3], added)
end
if added > 0 and ttl > 0 then
  for k = 1, 4 do
    redis.call('PEXPIRE', KEYS[k], ttl)
  end
end
return results
`;

// KEYS as above. ARGV: group, ids. Frees exactly the bytes the ledger holds
// for the deleted ids; entries written without a ledger free nothing.
const LEDGER_ACK_AND_DELETE_LUA = `
local acked = redis.call('XACK', KEYS[1], ARGV[1], unpack(ARGV, 2))
local freed = 0
for i = 2, #ARGV do
  local size = redis.call('HGET', KEYS[2], ARGV[i])
  if size then
    freed = freed + tonumber(size)
    redis.call('HDEL', KEYS[2], ARGV[i])
  end
end
redis.call('XDEL', KEYS[1], unpack(ARGV, 2))
if redis.call('XLEN', KEYS[1]) == 0 then
  redis.call('DEL', KEYS[2], KEYS[3], KEYS[4])
elseif freed > 0 then
  redis.call('DECRBY', KEYS[3], freed)
end
return acked
`;

const TRACKED_TRIMMING_XADD_LUA = `
local cap = tonumber(ARGV[1])
local before = redis.call('XLEN', KEYS[1])
local args = {}
if cap > 0 then
  args = {'MAXLEN', '=', tostring(cap), '*'}
else
  args = {'*'}
end
for i = 4, #ARGV do
  args[#args + 1] = ARGV[i]
end
local id = redis.call('XADD', KEYS[1], unpack(args))
local window = tonumber(ARGV[3])
if window > 0 then
  -- Exact MINID: an approximate trim can keep a whole old node past the window.
  local ms = tonumber(string.match(id, '^(%d+)'))
  redis.call('XTRIM', KEYS[1], 'MINID', '=', string.format('%.0f', ms - window))
end
local after = redis.call('XLEN', KEYS[1])
local ttl = tonumber(ARGV[2])
if ttl > 0 then
  redis.call('PEXPIRE', KEYS[1], ttl)
end
return {id, tostring(after), tostring(before + 1 - after)}
`;

// XINFO GROUPS answers each group as a flat [field, value, ...] list.
function groupInfoName(info: unknown): string | undefined {
    if (!Array.isArray(info)) return undefined;
    const at = info.indexOf('name');
    return at >= 0 ? String(info[at + 1]) : undefined;
}

/** Redis at maxmemory with noeviction answers `OOM command not allowed ...`
 *  to every command flagged DENYOOM. */
export function isRedisOomError(err: unknown): boolean {
    const message = err instanceof Error ? err.message : String(err);
    return message.startsWith('OOM ');
}

/** Redis answers `NOGROUP No such key ... or consumer group ...` when the
 *  stream key (and its groups) expired or was evicted. Lets callers self-heal
 *  by recreating the group instead of spinning on the error. */
export function isNoGroupError(err: unknown): boolean {
    const message = err instanceof Error ? err.message : String(err);
    return message.includes('NOGROUP');
}

export interface GroupRecovery {
    /** Short, searchable label for the recovery metric, e.g. 'ws-session'. */
    source: string;
    /** Recreate the missing group (plus any per-site keep-alive). */
    recreate: () => Promise<void>;
}

/** Self-heal a vanished consumer group. On NOGROUP, recreate the group and
 *  count it, then report handled so the caller continues its loop. A recreate
 *  failure is logged and reported NOT handled, so the caller falls back to its
 *  normal retry instead of the loop dying. */
export async function recoverMissingGroup(
    err: unknown,
    recovery: GroupRecovery
): Promise<boolean> {
    if (!isNoGroupError(err)) return false;
    try {
        await recovery.recreate();
    } catch (recreateErr) {
        getLogger('redis-stream').warn(
            'group recreate failed source=%s',
            recovery.source,
            {
                err: recreateErr
            }
        );
        return false;
    }
    Observability.incrementLabeledCounter('redis_group_recreated_total', {
        source: recovery.source
    });
    return true;
}

function decodeAutoclaimReply(reply: unknown): {
    entries: StreamEntry[];
    gaps: number;
} {
    // [next-cursor, [[id, [k, v, ...]], ...], [deleted-ids...]]
    const out = {entries: [] as StreamEntry[], gaps: 0};
    if (!Array.isArray(reply) || reply.length < 2) return out;
    const claimed = reply[1] as Array<[string, string[] | null] | null>;
    if (!Array.isArray(claimed)) return out;
    for (const entry of claimed) {
        // Redis 6.2 returns a trimmed pending entry as nil; Redis 7 lists it in reply[2].
        if (!entry || entry[1] === null) {
            out.gaps++;
            continue;
        }
        out.entries.push({id: entry[0], fields: decodeFields(entry[1])});
    }
    if (Array.isArray(reply[2])) out.gaps += reply[2].length;
    return out;
}

function decodeRangeReply(reply: unknown): StreamEntry[] {
    if (!Array.isArray(reply)) return [];
    const out: StreamEntry[] = [];
    for (const entry of reply as Array<[string, string[]] | null>) {
        if (!entry) continue;
        const [id, flat] = entry;
        out.push({id, fields: decodeFields(flat)});
    }
    return out;
}

function decodeReadReply(reply: unknown): StreamEntry[] {
    if (!Array.isArray(reply) || reply.length === 0) return [];
    const out: StreamEntry[] = [];
    for (const streamReply of reply) {
        const entries = (streamReply as [string, Array<[string, string[]]>])[1];
        if (!Array.isArray(entries)) continue;
        for (const [id, flatFields] of entries) {
            out.push({id, fields: decodeFields(flatFields)});
        }
    }
    return out;
}

function decodePendingReply(
    reply: unknown,
    startId: string,
    count: number
): PendingPage {
    const page: PendingPage = {
        entries: [],
        gapIds: [],
        nextId: startId,
        done: true
    };
    if (reply === null) return page;
    if (!Array.isArray(reply)) throw new Error('unexpected xreadgroup reply');
    let read = 0;
    for (const streamReply of reply as Array<
        [string, Array<[string, string[] | null]>]
    >) {
        for (const [id, flatFields] of streamReply[1]) {
            read++;
            page.nextId = id;
            if (flatFields === null) page.gapIds.push(id);
            else page.entries.push({id, fields: decodeFields(flatFields)});
        }
    }
    page.done = read < count;
    return page;
}

function decodeFields(flatFields: string[]): Record<string, string> {
    const fields: Record<string, string> = {};
    for (let i = 0; i + 1 < flatFields.length; i += 2) {
        fields[flatFields[i]] = flatFields[i + 1];
    }
    return fields;
}

const ORGANIZATION_APPEND_GATE_LUA = `
local organizations = cjson.decode(table.remove(ARGV))
for _, organization in ipairs(organizations) do
  if redis.call('HEXISTS', KEYS[#KEYS], organization) == 1 then
    return redis.error_reply('organization_deletion_fenced')
  end
end
table.remove(KEYS)
`;

const PLAIN_XADD_LUA = `
local args = {'*'}
if tonumber(ARGV[1]) > 0 then args = {'MAXLEN', '~', ARGV[1], '*'} end
for i = 2, #ARGV do args[#args + 1] = ARGV[i] end
return redis.call('XADD', KEYS[1], unpack(args))
`;

export function streamEntryOrganizations(
    fields: Record<string, string>
): string[] {
    const organizations = new Set<string>();
    const add = (organization: unknown): void => {
        if (typeof organization !== 'string' || !organization)
            throw new Error('organization_stream_origin_required');
        organizations.add(organization);
    };
    for (const key of ['organizationId', 'organization_id'])
        if (fields[key]) add(fields[key]);
    for (const key of ['entries', 'numeric', 'events']) {
        if (!fields[key]) continue;
        const rows: unknown = JSON.parse(fields[key]);
        if (!Array.isArray(rows))
            throw new Error('organization_stream_invalid_payload');
        for (const row of rows)
            add(row?.organizationId ?? row?.organization_id);
    }
    for (const key of ['entry', 'event']) {
        if (fields[key]) {
            const row = JSON.parse(fields[key]);
            add(
                row.organizationId ?? row.organization_id ?? '__global_audit__'
            );
        }
    }
    if (fields.record) add(JSON.parse(fields.record).o);
    if (fields.block) add(JSON.parse(fields.block).cursor?.organizationId);
    if (fields.batch) {
        const batch = JSON.parse(fields.batch);
        if (Array.isArray(batch.p_device)) {
            if (
                !Array.isArray(batch.p_organization_id) ||
                batch.p_organization_id.length !== batch.p_device.length
            )
                throw new Error('organization_stream_origin_required');
            for (const organization of batch.p_organization_id)
                add(organization);
        }
        const sources = JSON.parse(fields.sourceDevices ?? '[]') as {
            deviceListId: number;
            organizationId: string;
        }[];
        for (const device of batch.p_id ?? [])
            add(
                sources.find((source) => source.deviceListId === device)
                    ?.organizationId
            );
    }
    return [...organizations].sort();
}

const PURGE_ORGANIZATION_ENTRY_LUA = `
local rows = redis.call('XRANGE', KEYS[1], ARGV[1], ARGV[1])
if #rows == 0 then return 0 end
local expected = cjson.decode(ARGV[2])
if #rows[1][2] ~= #expected then return redis.error_reply('organization_stream_purge_conflict') end
for i, value in ipairs(expected) do if rows[1][2][i] ~= value then return redis.error_reply('organization_stream_purge_conflict') end end
local groups = redis.call('XINFO', 'GROUPS', KEYS[1])
for _, group in ipairs(groups) do
  for i = 1, #group, 2 do
    if group[i] == 'name' then redis.call('XACK', KEYS[1], group[i+1], ARGV[1]) end
  end
end
redis.call('XDEL', KEYS[1], ARGV[1])
if KEYS[2] ~= '' then
  local bytes = tonumber(redis.call('HGET', KEYS[2], ARGV[1]) or '0')
  redis.call('HDEL', KEYS[2], ARGV[1])
  if bytes > 0 then redis.call('DECRBY', KEYS[3], bytes) end
end
local replacement = cjson.decode(ARGV[3])
if #replacement > 0 then
  local args = {'*'}
  local bytes = 0
  for _, value in ipairs(replacement) do args[#args+1] = value; bytes = bytes + #value end
  local id = redis.call('XADD', KEYS[1], unpack(args))
  if KEYS[2] ~= '' then redis.call('HSET', KEYS[2], id, bytes); redis.call('INCRBY', KEYS[3], bytes) end
end
if KEYS[2] ~= '' and redis.call('XLEN', KEYS[1]) == 0 then redis.call('DEL', KEYS[2], KEYS[3], KEYS[4]) end
return 1
`;

export function removeOrganizationStreamFields(
    fields: Record<string, string>,
    scope: {
        organizationId: string;
        deviceIds: readonly number[];
        externalIds: readonly string[];
    }
): Record<string, string> | null {
    const deviceIds = new Set(scope.deviceIds);
    const externalIds = new Set(scope.externalIds);
    let changed = false;
    const keep = (row: Record<string, unknown>): boolean => {
        const organization = row.organizationId ?? row.organization_id ?? row.o;
        if (organization === scope.organizationId) {
            changed = true;
            return false;
        }
        if (
            !organization &&
            (deviceIds.has(
                Number(
                    row.device ??
                        row.deviceId ??
                        row.device_id ??
                        row.deviceListId ??
                        row.d
                )
            ) ||
                externalIds.has(
                    String(
                        row.externalId ??
                            row.external_id ??
                            row.shellyId ??
                            row.shellyID ??
                            row.shelly_id ??
                            ''
                    )
                ))
        )
            throw new Error('organization_stream_legacy_origin_ambiguous');
        return true;
    };
    const result = {...fields};
    if (!keep(fields)) return null;
    for (const key of ['entries', 'numeric', 'events']) {
        if (!fields[key]) continue;
        const rows = JSON.parse(fields[key]) as Record<string, unknown>[];
        if (!Array.isArray(rows))
            throw new Error('organization_stream_invalid_payload');
        result[key] = JSON.stringify(rows.filter(keep));
    }
    for (const key of ['entry', 'event'])
        if (fields[key] && !keep(JSON.parse(fields[key]))) return null;
    if (fields.record && !keep(JSON.parse(fields.record))) return null;
    if (fields.block && !keep(JSON.parse(fields.block).cursor)) return null;
    if (fields.batch) {
        const batch = JSON.parse(fields.batch) as Record<string, unknown[]>;
        const sources = JSON.parse(fields.sourceDevices ?? '[]') as Record<
            string,
            unknown
        >[];
        const byDevice = new Map(
            sources.map((row) => [Number(row.deviceListId), row])
        );
        const indices = (batch.p_id ?? batch.p_device ?? []).flatMap(
            (device, index) =>
                keep(
                    batch.p_device
                        ? {
                              device,
                              organizationId: batch.p_organization_id?.[index]
                          }
                        : (byDevice.get(Number(device)) ?? {device})
                )
                    ? [index]
                    : []
        );
        if (changed) {
            result.batch = JSON.stringify(
                Object.fromEntries(
                    Object.entries(batch).map(([key, values]) => [
                        key,
                        Array.isArray(values)
                            ? indices.map((index) => values[index])
                            : values
                    ])
                )
            );
            if (batch.p_id) {
                result.sourceDevices = JSON.stringify(
                    sources.filter(
                        (row) => row.organizationId !== scope.organizationId
                    )
                );
                const chunkRows = Number(fields.chunkRows),
                    firstChunk = Number(fields.firstChunk ?? 0);
                const receipts = fields.rowBatchIds
                    ? (JSON.parse(fields.rowBatchIds) as string[])
                    : (batch.p_id ?? []).map((_, index) =>
                          fields.batchId && chunkRows > 0
                              ? `${fields.batchId}.${firstChunk + Math.floor(index / chunkRows)}`
                              : ''
                      );
                result.rowBatchIds = JSON.stringify(
                    indices.map((index) => receipts[index])
                );
            }
        }
        if (!indices.length && changed) return null;
    }
    if (!changed) return fields;
    const payloads = ['entries', 'numeric', 'events'].filter(
        (key) => fields[key]
    );
    if (
        payloads.length &&
        payloads.every((key) => JSON.parse(result[key]).length === 0)
    )
        return null;
    const organizations = streamEntryOrganizations(result);
    result._organizationOrigins = JSON.stringify(organizations);
    if (result.organizationIds)
        result.organizationIds = JSON.stringify(organizations);
    return result;
}

export function evalOrganizationWrite(
    redis: Redis,
    organizationId: string | null | undefined,
    script: string,
    keyCount: number,
    ...args: (string | number)[]
): Promise<unknown> {
    if (organizationId === null) return redis.eval(script, keyCount, ...args);
    if (!organizationId) throw new Error('organization_redis_origin_required');
    return redis.eval(
        ORGANIZATION_APPEND_GATE_LUA + script,
        keyCount + 1,
        ...args.slice(0, keyCount),
        `${tuning.redis.keyPrefix}:organization:deletion:fences`,
        ...args.slice(keyCount),
        JSON.stringify([organizationId])
    );
}

export interface RedisCleanupCheckpoint {
    signal?: AbortSignal;
    assertFence?: () => Promise<void>;
}

export async function assertRedisCleanup(
    scope: RedisCleanupCheckpoint
): Promise<void> {
    scope.signal?.throwIfAborted();
    await scope.assertFence?.();
    scope.signal?.throwIfAborted();
}

export async function redisCleanupMutation<T>(
    scope: RedisCleanupCheckpoint,
    work: () => Promise<T>
): Promise<T> {
    await assertRedisCleanup(scope);
    return work();
}

export async function scanRedisKeys(
    redis: Redis,
    pattern: string,
    visit: (key: string) => Promise<void>,
    checkpoint: RedisCleanupCheckpoint = {}
): Promise<void> {
    let cursor = '0';
    do {
        await assertRedisCleanup(checkpoint);
        const page = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 100);
        await assertRedisCleanup(checkpoint);
        cursor = page[0];
        for (const key of page[1]) {
            await assertRedisCleanup(checkpoint);
            await visit(key);
        }
    } while (cursor !== '0');
}

export function organizationFencedScript(script: string): string {
    return ORGANIZATION_APPEND_GATE_LUA + script;
}

const PRUNE_SHARED_KEYSETS_LUA = `
local page = redis.call('HSCAN',KEYS[2],ARGV[1],'COUNT',100)
for i=1,#page[2],2 do
  local field = page[2][i]
  local referenced = false
  local after = '-'
  while not referenced do
    local rows = redis.call('XRANGE',KEYS[1],after,'+','COUNT',100)
    if #rows == 0 then break end
    for _, row in ipairs(rows) do
      for at=1,#row[2],2 do if row[2][at] == 'keyset' and row[2][at+1] == field then referenced = true end end
    end
    after = '(' .. rows[#rows][1]
  end
  if not referenced then
    redis.call('HDEL',KEYS[2],field)
    if redis.call('EXISTS',KEYS[3]) == 1 then redis.call('DECRBY',KEYS[3],#field + #page[2][i+1]) end
  end
end
return page[1]
`;
