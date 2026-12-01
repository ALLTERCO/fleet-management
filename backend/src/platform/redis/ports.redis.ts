import {randomUUID} from 'node:crypto';
import {basename} from 'node:path';

import {tuning} from '../config';
import * as Observability from '../observability/Observability';
import {type CategoryLogger} from '../shared/services/logging/logger';
import {mergeStatusObjects} from '../shared/utils/statusMerge';
import {RATE_LIMITER_TTL_MS} from './ports';
import {
    eventReplayCacheKey,
    getLane,
    isHistoricalWindow,
    laneIndexFor
} from './ports.shared';
import {getSharedRedis} from './RedisClients';
import {getSharedPubSub} from './RedisPubSub';
import {
    assertRedisCleanup,
    evalOrganizationWrite,
    organizationFencedScript,
    type RedisCleanupCheckpoint,
    RedisStream,
    redisCleanupMutation,
    scanRedisKeys
} from './RedisStream';
import {redisAdapterLog} from './services/ports/adapterLog.slot';
import {RedisModulePortsSlot} from './services/ports/redisModulePorts.slot';
import {
    isRedisWriteBackpressureError,
    runWithRedisWriteCapacity
} from './services/redisCommandBackpressure.service';
import {createUploadQuotaStore} from './services/redisUploadQuota.service';
import {organizationDeletionFenceKey} from './streamClients';
import {getInstanceId} from './utils/redisInstanceId.util';
import {
    waitingEntryTtlMs,
    wakeupPeriodFromStatus
} from './utils/redisWaitingTtl.util';

import type {ObservabilityRecorder} from '../observability/services/observabilityRecorder.service';
import type {
    BluetoothRouteCachePort,
    BluetoothTelemetryArbiterPort,
    BluetoothTelemetrySourceClaim,
    BulkAcceptJobRecord,
    BulkAcceptJobStorePort,
    ConsoleLogPeerLine,
    ConsoleLogSignalsPort,
    DeviceGuiSessionPort,
    DeviceIdentityFencePort,
    DeviceIngestPort,
    DeviceOwnershipClaim,
    DeviceOwnershipLease,
    DeviceOwnershipPort,
    DeviceOwnershipRenewal,
    DeviceShadowPort,
    DeviceSignal,
    DeviceSignalsPort,
    DeviceTrustCachePort,
    DeviceTrustSignal,
    DeviceTrustSignalsPort,
    EmSyncDownload,
    EmSyncDownloadsPort,
    EventReplayCachePort,
    EventReplayResult,
    ExportOwnershipPort,
    IngressAuditPort,
    KvStorePort,
    LeadershipFactory,
    LeadershipOptions,
    LeadershipPort,
    NodeRedEditorSessionPort,
    NodeRedEditorSessionRecord,
    OrganizationDeletionStreamsPort,
    OrgSignal,
    OrgSignalsPort,
    RateLimitBucketSpec,
    RateLimiterConsumeOpts,
    RateLimiterMultiConsumeResult,
    RateLimiterPort,
    Reservation,
    ReservationPort,
    SessionSignal,
    SessionSignalsPort,
    TripPath,
    UploadQuotaPort,
    UploadSessionPort,
    UploadTicketPort,
    WaitingEntry,
    WaitingStorePort
} from './ports';

export const redisUploadQuota: UploadQuotaPort = {
    acquire: (input) =>
        createUploadQuotaStore(getSharedRedis().cmd).acquire(input),
    extend: (scope, sessionId, bytes, expiresAtMs) =>
        createUploadQuotaStore(getSharedRedis().cmd).extend(
            scope,
            sessionId,
            bytes,
            expiresAtMs
        ),
    release: (scope, sessionId, bytes) =>
        createUploadQuotaStore(getSharedRedis().cmd).release(
            scope,
            sessionId,
            bytes
        )
};

const orgChannel = (orgId: string) =>
    `${tuning.redis.pubsubChannelPrefix}:org:${orgId}`;
const orgPattern = () => `${tuning.redis.pubsubChannelPrefix}:org:*`;
const deviceChannel = () => `${tuning.redis.pubsubChannelPrefix}:device`;
const sessionChannel = () => `${tuning.redis.pubsubChannelPrefix}:session`;
const consoleLogChannel = () =>
    `${tuning.redis.pubsubChannelPrefix}:console-log`;
const deviceTrustChannel = () =>
    `${tuning.redis.pubsubChannelPrefix}:device-trust`;
const deviceGuiRevocationChannel = () =>
    `${tuning.redis.pubsubChannelPrefix}:device-gui-revoked`;

function readSignal<T>(payload: string, category: string): T | null {
    try {
        return JSON.parse(payload) as T;
    } catch {
        Observability.incrementLabeledCounter('pubsub_poison_total', {
            category
        });
        return null;
    }
}

export const redisOrgSignals: OrgSignalsPort = {
    async publish(signal) {
        const enriched: OrgSignal = {...signal, instanceId: getInstanceId()};
        await getSharedPubSub().publish(
            orgChannel(enriched.orgId),
            JSON.stringify(enriched)
        );
    },
    async onAny(handler) {
        const self = getInstanceId();
        await getSharedPubSub().psubscribe(
            orgPattern(),
            (_pattern, _channel, payload) => {
                const signal = readSignal<OrgSignal>(payload, 'org');
                if (signal && signal.instanceId !== self) handler(signal);
            }
        );
    }
};

export const redisDeviceSignals: DeviceSignalsPort = {
    async publish(signal) {
        const enriched: DeviceSignal = {
            ...signal,
            instanceId: getInstanceId()
        };
        await getSharedPubSub().publish(
            deviceChannel(),
            JSON.stringify(enriched)
        );
    },
    async on(handler) {
        const self = getInstanceId();
        await getSharedPubSub().subscribe(
            deviceChannel(),
            (_channel, payload) => {
                const signal = readSignal<DeviceSignal>(payload, 'device');
                if (signal && signal.instanceId !== self) handler(signal);
            }
        );
    }
};

export const redisSessionSignals: SessionSignalsPort = {
    async publish(signal) {
        const enriched: SessionSignal = {
            ...signal,
            instanceId: getInstanceId()
        };
        await getSharedPubSub().publish(
            sessionChannel(),
            JSON.stringify(enriched)
        );
    },
    async on(handler) {
        const self = getInstanceId();
        await getSharedPubSub().subscribe(
            sessionChannel(),
            (_channel, payload) => {
                const signal = readSignal<SessionSignal>(payload, 'session');
                if (signal && signal.instanceId !== self) handler(signal);
            }
        );
    }
};

interface ConsoleLogMessage {
    instanceId: string;
    lines: ConsoleLogPeerLine[];
}

// One message per appender flush, so its size is bounded by the flush: at most
// the buffer length in lines, each cut to the line cap.
export const redisConsoleLogSignals: ConsoleLogSignalsPort = {
    async publish(lines) {
        if (lines.length === 0) return;
        const message: ConsoleLogMessage = {
            instanceId: getInstanceId(),
            lines: [...lines]
        };
        await getSharedPubSub().publish(
            consoleLogChannel(),
            JSON.stringify(message)
        );
    },
    async on(handler) {
        const self = getInstanceId();
        await getSharedPubSub().subscribe(
            consoleLogChannel(),
            (_channel, payload) => {
                const message = readSignal<ConsoleLogMessage>(
                    payload,
                    'console-log'
                );
                if (
                    message &&
                    message.instanceId !== self &&
                    Array.isArray(message.lines)
                ) {
                    handler(message.lines);
                }
            }
        );
    }
};

export const redisDeviceTrustSignals: DeviceTrustSignalsPort = {
    async publish(signal) {
        const enriched: DeviceTrustSignal = {
            ...signal,
            instanceId: getInstanceId()
        };
        await getSharedPubSub().publish(
            deviceTrustChannel(),
            JSON.stringify(enriched)
        );
    },
    async on(handler) {
        const self = getInstanceId();
        await getSharedPubSub().subscribe(
            deviceTrustChannel(),
            (_channel, payload) => {
                const signal = readSignal<DeviceTrustSignal>(
                    payload,
                    'device-trust'
                );
                if (signal && signal.instanceId !== self) handler(signal);
            }
        );
    }
};

const trustCacheKey = (key: string) =>
    `${tuning.redis.keyPrefix}:device-trust:${key}`;

export function makeRedisDeviceTrustCache(
    recorder: ObservabilityRecorder
): DeviceTrustCachePort {
    return {
        async get(key) {
            const {cmd} = getSharedRedis();
            try {
                return (await cmd.get(trustCacheKey(key))) ?? null;
            } catch (err) {
                recorder.incrementCounter('device_trust_cache_errors_total');
                redisAdapterLog().logger.warn('trust cache get failed', {err});
                // Fall back to DB on doubt.
                return null;
            }
        },
        async set(key, value, ttlSec) {
            try {
                await setOwnedRedisString(trustCacheKey(key), value, ttlSec);
            } catch (err) {
                recorder.incrementCounter('device_trust_cache_errors_total');
                redisAdapterLog().logger.warn('trust cache set failed', {err});
            }
        },
        async del(key) {
            const {cmd} = getSharedRedis();
            // Eviction failure must surface, not serve stale trust.
            await cmd.del(trustCacheKey(key));
        }
    };
}

const bluetoothRouteGenerationKey = (organizationId: string) =>
    `${tuning.redis.keyPrefix}:blu-route-generation:${organizationId}`;
const bluetoothGatewayRouteGenerationKey = (
    organizationId: string,
    gatewayExternalId: string
) =>
    `${tuning.redis.keyPrefix}:blu-route-generation:${organizationId}:${gatewayExternalId}`;
const bluetoothRouteKey = (organizationId: string, gatewayExternalId: string) =>
    `${tuning.redis.keyPrefix}:blu-route:${organizationId}:${gatewayExternalId}`;

const BLU_ROUTE_SET_IF_CURRENT_LUA = `
local current = (redis.call('GET', KEYS[1]) or '0') .. ':' ..
                (redis.call('GET', KEYS[2]) or '0')
if current ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[3], ARGV[2], 'EX', ARGV[3])
return 1
`.trim();

export const redisBluetoothRouteCache: BluetoothRouteCachePort = {
    async read(organizationId, gatewayExternalId) {
        const routes = await redisBluetoothRouteCache.readMany(organizationId, [
            gatewayExternalId
        ]);
        return (
            routes.get(gatewayExternalId) ?? {
                generation: '0:0',
                payload: null
            }
        );
    },
    async readMany(organizationId, gatewayExternalIds) {
        const gateways = [...new Set(gatewayExternalIds)];
        if (gateways.length === 0) return new Map();
        const {cmd} = getSharedRedis();
        const keys = [bluetoothRouteGenerationKey(organizationId)];
        for (const gatewayExternalId of gateways) {
            keys.push(
                bluetoothGatewayRouteGenerationKey(
                    organizationId,
                    gatewayExternalId
                ),
                bluetoothRouteKey(organizationId, gatewayExternalId)
            );
        }
        const values = await cmd.mget(...keys);
        const orgGeneration = values[0] ?? '0';
        return new Map(
            gateways.map((gatewayExternalId, index) => {
                const gatewayGeneration = values[index * 2 + 1] ?? '0';
                const stored = values[index * 2 + 2];
                const generation = `${orgGeneration}:${gatewayGeneration}`;
                if (!stored) {
                    return [
                        gatewayExternalId,
                        {generation, payload: null}
                    ] as const;
                }
                const newline = stored.indexOf('\n');
                return [
                    gatewayExternalId,
                    {
                        generation,
                        payload:
                            newline > 0 &&
                            stored.slice(0, newline) === generation
                                ? stored.slice(newline + 1)
                                : null
                    }
                ] as const;
            })
        );
    },
    async setIfCurrent(
        organizationId,
        gatewayExternalId,
        generation,
        payload,
        ttlSec
    ) {
        const {cmd} = getSharedRedis();
        const result = await runWithRedisWriteCapacity(
            cmd,
            tuning.redis.writeMaxPendingCommands,
            'blu-route-cache',
            () =>
                evalOrganizationWrite(
                    cmd,
                    organizationId,
                    BLU_ROUTE_SET_IF_CURRENT_LUA,
                    3,
                    bluetoothRouteGenerationKey(organizationId),
                    bluetoothGatewayRouteGenerationKey(
                        organizationId,
                        gatewayExternalId
                    ),
                    bluetoothRouteKey(organizationId, gatewayExternalId),
                    String(generation),
                    `${generation}\n${payload}`,
                    String(ttlSec)
                )
        );
        return Number(result) === 1;
    },
    async setManyIfCurrent(organizationId, entries, ttlSec) {
        if (entries.length === 0) return [];
        const {cmd} = getSharedRedis();
        const results = await runWithRedisWriteCapacity(
            cmd,
            tuning.redis.writeMaxPendingCommands,
            'blu-route-cache',
            async () => {
                const pipeline = cmd.pipeline();
                for (const entry of entries) {
                    pipeline.eval(
                        organizationFencedScript(BLU_ROUTE_SET_IF_CURRENT_LUA),
                        4,
                        bluetoothRouteGenerationKey(organizationId),
                        bluetoothGatewayRouteGenerationKey(
                            organizationId,
                            entry.gatewayExternalId
                        ),
                        bluetoothRouteKey(
                            organizationId,
                            entry.gatewayExternalId
                        ),
                        organizationDeletionFenceKey(),
                        entry.generation,
                        `${entry.generation}\n${entry.payload}`,
                        String(ttlSec),
                        JSON.stringify([organizationId])
                    );
                }
                return pipeline.exec();
            }
        );
        if (!results || results.length !== entries.length) {
            throw new Error('incomplete BLU route-cache pipeline response');
        }
        return results.map(([error, value]) => {
            if (error) throw error;
            return Number(value) === 1;
        });
    },
    async invalidateGateway(organizationId, gatewayExternalId) {
        const {cmd} = getSharedRedis();
        return await cmd.incr(
            bluetoothGatewayRouteGenerationKey(
                organizationId,
                gatewayExternalId
            )
        );
    },
    async invalidateOrg(organizationId) {
        const {cmd} = getSharedRedis();
        return await cmd.incr(bluetoothRouteGenerationKey(organizationId));
    }
};

const bluetoothTelemetryPacketKey = (claim: BluetoothTelemetrySourceClaim) =>
    `${tuning.redis.keyPrefix}:blu-telemetry-packet:${claim.organizationId}:${claim.bluetoothDeviceListId}:${claim.packetKey}`;

// SET NX PX claims the packet; the GET lets the owner's own retry through.
const BLU_TELEMETRY_CLAIM_LUA = `
if redis.call('SET', KEYS[1], ARGV[1], 'NX', 'PX', ARGV[2]) then
    return 1
end
return redis.call('GET', KEYS[1]) == ARGV[1] and 1 or 0
`.trim();

export const redisBluetoothTelemetryArbiter: BluetoothTelemetryArbiterPort = {
    async acceptMany(claims, ttlMs) {
        if (claims.length === 0) return [];
        const {coordination} = getSharedRedis();
        const pipeline = coordination.pipeline();
        for (const claim of claims) {
            pipeline.eval(
                organizationFencedScript(BLU_TELEMETRY_CLAIM_LUA),
                2,
                bluetoothTelemetryPacketKey(claim),
                organizationDeletionFenceKey(),
                claim.gatewayExternalId,
                String(ttlMs),
                JSON.stringify([claim.organizationId])
            );
        }
        const results = await pipeline.exec();
        if (!results || results.length !== claims.length) {
            throw new Error('BLU telemetry arbiter returned incomplete result');
        }
        return results.map(([error, value]) => {
            if (error) throw error;
            return Number(value) === 1;
        });
    }
};

const APPEND_ERROR_LOG_RATE = 100;

export function makeRedisDeviceIngest(
    log: CategoryLogger,
    recorder: ObservabilityRecorder
): DeviceIngestPort {
    let appendErrorCounter = 0;

    return {
        async appendFrame(shellyID, fields) {
            const index = laneIndexFor(shellyID);
            const stream = new RedisStream(
                getSharedRedis().cmd,
                getLane(index).key,
                {
                    maxPendingWrites: tuning.redis.writeMaxPendingCommands,
                    organizationFenceKey: organizationDeletionFenceKey()
                }
            );
            try {
                await stream.append(
                    {shellyID, ...fields},
                    {
                        maxlen: tuning.ingest.maxlen,
                        ttlMs: tuning.ingest.ttlMs
                    }
                );
                recorder.incrementLabeledCounter(
                    'device_ingest_appended_total',
                    {lane: String(index)}
                );
            } catch (err) {
                recorder.incrementCounter('device_ingest_append_errors');
                if (appendErrorCounter++ % APPEND_ERROR_LOG_RATE === 0) {
                    log.error(
                        'append failed lane=%d shellyID=%s (1-in-%d sample)',
                        index,
                        shellyID,
                        APPEND_ERROR_LOG_RATE,
                        {err}
                    );
                }
                throw err;
            }
        }
    };
}

const ingressAuditKey = () => `${tuning.redis.keyPrefix}:ingress-audit`;

// Atomic FIFO drain: read the oldest up-to-N, then trim exactly those off. A
// second drainer sees only what's left, so no record flushes twice.
const INGRESS_AUDIT_DRAIN_LUA = `
local items = redis.call('LRANGE', KEYS[1], 0, ARGV[1] - 1)
if #items > 0 then redis.call('LTRIM', KEYS[1], #items, -1) end
return items
`.trim();

export function makeRedisIngressAudit(
    recorder: ObservabilityRecorder
): IngressAuditPort {
    return {
        async push(
            record: string,
            maxlen: number,
            ttlMs: number
        ): Promise<void> {
            const {cmd} = getSharedRedis();
            try {
                const key = ingressAuditKey();
                await runWithRedisWriteCapacity(
                    cmd,
                    tuning.redis.writeMaxPendingCommands,
                    'ingress-audit',
                    async () => {
                        await evalOrganizationWrite(
                            cmd,
                            serializedOrganization(record),
                            "redis.call('RPUSH',KEYS[1],ARGV[1]); redis.call('LTRIM',KEYS[1],-tonumber(ARGV[2]),-1); redis.call('PEXPIRE',KEYS[1],ARGV[3]); return 1",
                            1,
                            key,
                            record,
                            maxlen,
                            ttlMs
                        );
                    }
                );
            } catch (err) {
                recorder.incrementCounter('ingress_audit_push_errors');
                if (!isRedisWriteBackpressureError(err)) {
                    redisAdapterLog().logger.warn('ingress-audit push failed', {
                        err
                    });
                }
                throw err;
            }
        },
        async drain(max: number): Promise<string[]> {
            const {cmd} = getSharedRedis();
            try {
                const items = (await cmd.eval(
                    INGRESS_AUDIT_DRAIN_LUA,
                    1,
                    ingressAuditKey(),
                    String(max)
                )) as string[] | null;
                return items ?? [];
            } catch (err) {
                recorder.incrementCounter('ingress_audit_drain_errors');
                redisAdapterLog().logger.warn('ingress-audit drain failed', {
                    err
                });
                return [];
            }
        },
        async size(): Promise<number> {
            const {cmd} = getSharedRedis();
            try {
                return await cmd.llen(ingressAuditKey());
            } catch {
                return 0;
            }
        }
    };
}

export function makeRedisEventReplayCache(
    recorder: ObservabilityRecorder
): EventReplayCachePort<TripPath> {
    return {
        async get(orgId, params, fetcher) {
            const key = eventReplayCacheKey(orgId, params);
            const {cmd} = getSharedRedis();
            const window = isHistoricalWindow(params.to)
                ? 'historical'
                : 'rolling';
            try {
                const cached = await cmd.get(key);
                if (cached) {
                    recorder.incrementLabeledCounter(
                        'event_replay_cache_hits_total',
                        {window}
                    );
                    return JSON.parse(cached) as EventReplayResult<TripPath>;
                }
            } catch (err) {
                redisAdapterLog().logger.warn(
                    'cache read failed; falling back to live query: %s',
                    err instanceof Error ? err.message : String(err)
                );
                recorder.incrementLabeledCounter(
                    'event_replay_cache_errors_total',
                    {op: 'read'}
                );
            }
            recorder.incrementLabeledCounter(
                'event_replay_cache_misses_total',
                {window}
            );
            const result = await fetcher();
            try {
                const ttl =
                    window === 'historical'
                        ? tuning.device.eventReplayCacheHistoricalSec
                        : tuning.device.eventReplayCacheRollingSec;
                if (ttl > 0) {
                    await evalOrganizationWrite(
                        cmd,
                        orgId,
                        "return redis.call('SET',KEYS[1],ARGV[1],'EX',ARGV[2])",
                        1,
                        key,
                        JSON.stringify(result),
                        ttl
                    );
                }
            } catch (err) {
                redisAdapterLog().logger.warn(
                    'cache write failed: %s',
                    err instanceof Error ? err.message : String(err)
                );
                recorder.incrementLabeledCounter(
                    'event_replay_cache_errors_total',
                    {op: 'write'}
                );
            }
            return result;
        }
    };
}

// allow-oom: a lease is a few bytes, and the leader is what drains the
// streams that free memory; without it no node drains while Redis is full.
const ACQUIRE_LUA = `#!lua flags=allow-oom
return redis.call('set', KEYS[1], ARGV[1], 'PX', ARGV[2], 'NX')`;
const RELEASE_LUA = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end`;
const RENEW_LUA = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end`;

class RedisLeader implements LeadershipPort {
    readonly #name: string;
    readonly #key: string;
    readonly #token = randomUUID();
    readonly #onAcquire?: () => void | Promise<void>;
    readonly #onLose?: () => void | Promise<void>;
    #isLeader = false;
    #timer: ReturnType<typeof setInterval> | undefined;
    #stopped = false;

    constructor(
        opts: LeadershipOptions,
        private readonly recorder: ObservabilityRecorder
    ) {
        this.#name = opts.name;
        this.#key = `${tuning.redis.pubsubChannelPrefix}:leader:${opts.name}`;
        this.#onAcquire = opts.onAcquire;
        this.#onLose = opts.onLose;
    }

    isLeader(): boolean {
        return this.#isLeader;
    }

    async start(): Promise<void> {
        if (this.#timer) return;
        await this.#tryAcquire();
        this.#timer = setInterval(
            () => void this.#tick(),
            tuning.redis.leaderRenewMs
        );
        this.#timer.unref?.();
    }

    async stop(): Promise<void> {
        this.#stopped = true;
        if (this.#timer) clearInterval(this.#timer);
        this.#timer = undefined;
        if (this.#isLeader) await this.#release();
    }

    async #tryAcquire(): Promise<void> {
        try {
            // Inside the try: a timer tick after Redis is shut down is a failed attempt, not a crash.
            const {cmd} = getSharedRedis();
            const res = await cmd.eval(
                ACQUIRE_LUA,
                1,
                this.#key,
                this.#token,
                String(tuning.redis.leaderLeaseMs)
            );
            if (res === 'OK') {
                this.#isLeader = true;
                this.recorder.incrementLabeledCounter('leader_acquired_total', {
                    name: this.#name
                });
                redisAdapterLog().logger.info(
                    'acquired leadership: %s',
                    this.#name
                );
                await this.#onAcquire?.();
            }
        } catch (err) {
            this.recorder.incrementCounter('leader_acquire_errors');
            redisAdapterLog().logger.warn(
                'acquire failed name=%s',
                this.#name,
                {err}
            );
        }
    }

    async #renew(): Promise<boolean> {
        try {
            const {cmd} = getSharedRedis();
            const res = (await cmd.eval(
                RENEW_LUA,
                1,
                this.#key,
                this.#token,
                String(tuning.redis.leaderLeaseMs)
            )) as number;
            return res === 1;
        } catch (err) {
            this.recorder.incrementCounter('leader_renew_errors');
            redisAdapterLog().logger.warn('renew failed name=%s', this.#name, {
                err
            });
            return false;
        }
    }

    async #release(): Promise<void> {
        try {
            const {cmd} = getSharedRedis();
            await cmd.eval(RELEASE_LUA, 1, this.#key, this.#token);
        } catch (err) {
            redisAdapterLog().logger.warn(
                'release failed name=%s',
                this.#name,
                {err}
            );
        }
        this.#isLeader = false;
    }

    async #tick(): Promise<void> {
        if (this.#stopped) return;
        if (this.#isLeader) {
            const ok = await this.#renew();
            if (!ok) {
                this.#isLeader = false;
                this.recorder.incrementLabeledCounter('leader_lost_total', {
                    name: this.#name
                });
                redisAdapterLog().logger.warn(
                    'lost leadership: %s',
                    this.#name
                );
                await this.#onLose?.();
            }
        } else {
            await this.#tryAcquire();
        }
    }
}

export function makeRedisLeadershipFactory(
    recorder: ObservabilityRecorder
): LeadershipFactory {
    return {
        create(opts) {
            return new RedisLeader(opts, recorder);
        }
    };
}

export function makeRedisKvStore(): KvStorePort {
    return {
        async get(key) {
            return await getSharedRedis().cmd.get(key);
        },
        async set(key, value, ttlSec) {
            await setOwnedRedisString(key, value, ttlSec);
        },
        async setIfAbsent(key, value, ttlSec) {
            const cmd = getSharedRedis().cmd;
            const organizationId = serializedOrganization(value);
            if (organizationId === null) {
                const written =
                    ttlSec !== undefined
                        ? await cmd.set(key, value, 'EX', ttlSec, 'NX')
                        : await cmd.set(key, value, 'NX');
                return written === 'OK';
            }
            const written = await evalOrganizationWrite(
                cmd,
                organizationId,
                "if tonumber(ARGV[2]) > 0 then return redis.call('SET',KEYS[1],ARGV[1],'EX',ARGV[2],'NX') end return redis.call('SET',KEYS[1],ARGV[1],'NX')",
                1,
                key,
                value,
                String(ttlSec ?? 0)
            );
            return written === 'OK';
        },
        async compareAndSet(key, expected, value, ttlSec) {
            const swapped = await evalOrganizationWrite(
                getSharedRedis().cmd,
                serializedOrganization(value),
                KV_COMPARE_AND_SET_LUA,
                1,
                key,
                expected,
                value,
                ttlSec === undefined ? '0' : String(ttlSec)
            );
            return swapped === 1;
        },
        async compareAndDelete(key, expected) {
            const deleted = await getSharedRedis().cmd.eval(
                KV_COMPARE_AND_DELETE_LUA,
                1,
                key,
                expected
            );
            return deleted === 1;
        },
        async delete(key) {
            await getSharedRedis().cmd.del(key);
        }
    };
}

// One round trip: two nodes cannot both take the key from its last owner.
const KV_COMPARE_AND_SET_LUA = `
if redis.call('get', KEYS[1]) ~= ARGV[1] then return 0 end
if tonumber(ARGV[3]) > 0 then
  redis.call('set', KEYS[1], ARGV[2], 'EX', tonumber(ARGV[3]))
else
  redis.call('set', KEYS[1], ARGV[2], 'KEEPTTL')
end
return 1`;

const KV_COMPARE_AND_DELETE_LUA = `
if redis.call('get', KEYS[1]) ~= ARGV[1] then return 0 end
return redis.call('del', KEYS[1])`;

// All-or-nothing: check every bucket, then decrement all. Denial writes
// nothing (returns 1-based denied index), so there is no refund race.
const RATE_LIMITER_MULTI_LUA = `
local n = #KEYS
local now_ms = tonumber(ARGV[n * 2 + 1])
local ttl_ms = tonumber(ARGV[n * 2 + 2])
local new_tokens = {}
for i = 1, n do
  local capacity = tonumber(ARGV[i * 2 - 1])
  local refill_per_sec = tonumber(ARGV[i * 2])
  local h = redis.call('hmget', KEYS[i], 'tokens', 'updated')
  local tokens = tonumber(h[1])
  local updated = tonumber(h[2])
  if tokens == nil then
    tokens = capacity
  else
    local delta = math.max(0, now_ms - updated) / 1000
    tokens = math.min(capacity, tokens + delta * refill_per_sec)
  end
  if tokens < 1 then return i end
  new_tokens[i] = tokens - 1
end
for i = 1, n do
  redis.call('hmset', KEYS[i], 'tokens', new_tokens[i], 'updated', now_ms)
  redis.call('pexpire', KEYS[i], ttl_ms)
end
return 0
`.trim();

const rateLimitKey = (key: string) =>
    `${tuning.redis.keyPrefix}:ratelimit:${key}`;

// Fail-open on outage so a Redis blip can't drop hot-path traffic or block a
// DLQ spill. Security caps (anti-spam) opt into failClosed:true.
export function rateLimitOutageDecision(
    opts?: RateLimiterConsumeOpts
): RateLimiterMultiConsumeResult {
    return {allowed: !opts?.failClosed};
}

export function makeRedisRateLimiter(
    recorder: ObservabilityRecorder
): RateLimiterPort {
    const limiter: RateLimiterPort = {
        // consume is the n=1 case of consumeMany — one home for the algorithm.
        async consume(
            key: string,
            capacity: number,
            refillPerSec: number,
            opts?: RateLimiterConsumeOpts
        ): Promise<boolean> {
            const result = await limiter.consumeMany(
                [{key, capacity, refillPerSec}],
                opts
            );
            return result.allowed;
        },
        async consumeMany(
            buckets: RateLimitBucketSpec[],
            opts?: RateLimiterConsumeOpts
        ): Promise<RateLimiterMultiConsumeResult> {
            if (buckets.length === 0) return {allowed: true};
            const {cmd} = getSharedRedis();
            const keys = buckets.map((b) => rateLimitKey(b.key));
            const args = buckets.flatMap((b) => [
                String(b.capacity),
                String(b.refillPerSec)
            ]);
            try {
                const res = (await cmd.eval(
                    RATE_LIMITER_MULTI_LUA,
                    keys.length,
                    ...keys,
                    ...args,
                    String(Date.now()),
                    String(RATE_LIMITER_TTL_MS)
                )) as number;
                if (res === 0) return {allowed: true};
                return {allowed: false, deniedIndex: res - 1};
            } catch (err) {
                recorder.incrementCounter('rate_limit_redis_errors_total');
                redisAdapterLog().logger.warn(
                    'redis rate-limit failed keys=%s',
                    buckets.map((b) => b.key).join(','),
                    {err}
                );
                return rateLimitOutageDecision(opts);
            }
        }
    };
    return limiter;
}

// INCR + EXPIRE in one round-trip so a glitch can't leak a TTL-less key.
const INCR_WITH_EXPIRE =
    "local n = redis.call('INCR', KEYS[1]); if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end; return n";
const DECR_IF_EXISTS =
    "if redis.call('EXISTS', KEYS[1]) == 1 then return redis.call('DECR', KEYS[1]) else return -1 end";

interface ReservationCmd {
    eval(
        script: string,
        numKeys: number,
        ...args: (string | number)[]
    ): Promise<unknown>;
}

export async function reserveWith(
    cmd: ReservationCmd,
    key: string,
    capacity: number,
    ttlSec: number,
    recorder: ObservabilityRecorder
): Promise<Reservation> {
    try {
        const newCount = Number(
            await cmd.eval(INCR_WITH_EXPIRE, 1, key, ttlSec)
        );
        if (newCount > capacity) {
            await cmd.eval(DECR_IF_EXISTS, 1, key);
            return {ok: false, reason: 'at_capacity'};
        }
        return {
            ok: true,
            release: async () => {
                try {
                    await cmd.eval(DECR_IF_EXISTS, 1, key);
                } catch (err) {
                    redisAdapterLog().logger.warn(
                        'reservation release failed key=%s',
                        key,
                        {
                            err
                        }
                    );
                }
            }
        };
    } catch (err) {
        recorder.incrementCounter('reservation_redis_errors_total');
        redisAdapterLog().logger.warn(
            'reservation reserve failed key=%s',
            key,
            {err}
        );
        // Report the outage; the caller owns the fail-open/closed decision.
        return {ok: false, reason: 'backend_error'};
    }
}

export function makeRedisReservation(
    recorder: ObservabilityRecorder
): ReservationPort {
    return {
        async reserve(key, capacity, ttlSec) {
            const {cmd} = getSharedRedis();
            const fullKey = `${tuning.redis.keyPrefix}:reservation:${key}`;
            return reserveWith(
                cmd as ReservationCmd,
                fullKey,
                capacity,
                ttlSec,
                recorder
            );
        }
    };
}

const ownershipKey = (shellyID: string) =>
    `${tuning.redis.keyPrefix}:device:${shellyID}:owner`;
const identityFenceKey = (shellyID: string) =>
    `${tuning.redis.keyPrefix}:device:${shellyID}:identity-fence`;
const CLAIM_DEVICE_LUA = `if redis.call('exists', KEYS[2]) == 1 then return 0 end; local current = redis.call('get', KEYS[1]); if not current or current == ARGV[4] or string.sub(current, 1, string.len(ARGV[1])) == ARGV[1] then redis.call('psetex', KEYS[1], ARGV[3], ARGV[2]); return 1 else return 0 end`;

function ownershipToken(lease: DeviceOwnershipLease): string {
    return `${lease.ownerId}:${lease.leaseId}`;
}

function ownershipOwner(token: string): string {
    const separator = token.indexOf(':');
    return separator === -1 ? token : token.slice(0, separator);
}

export function makeRedisDeviceIdentityFence(
    recorder: ObservabilityRecorder
): DeviceIdentityFencePort {
    return {
        async acquire(shellyIDs, token, ttlMs) {
            const {cmd} = getSharedRedis();
            const acquired: string[] = [];
            try {
                for (const shellyID of [...new Set(shellyIDs)].sort()) {
                    const key = identityFenceKey(shellyID);
                    const result = await cmd.set(key, token, 'PX', ttlMs, 'NX');
                    if (result === 'OK') {
                        acquired.push(key);
                        continue;
                    }
                    for (const acquiredKey of acquired) {
                        await cmd.eval(RELEASE_LUA, 1, acquiredKey, token);
                    }
                    return false;
                }
                return true;
            } catch (err) {
                recorder.incrementCounter('device_identity_fence_errors_total');
                redisAdapterLog().logger.warn('identity fence acquire failed', {
                    err
                });
                for (const acquiredKey of acquired) {
                    await cmd.eval(RELEASE_LUA, 1, acquiredKey, token);
                }
                return false;
            }
        },
        async release(shellyIDs, token) {
            const {cmd} = getSharedRedis();
            for (const shellyID of new Set(shellyIDs)) {
                try {
                    await cmd.eval(
                        RELEASE_LUA,
                        1,
                        identityFenceKey(shellyID),
                        token
                    );
                } catch (err) {
                    recorder.incrementCounter(
                        'device_identity_fence_errors_total'
                    );
                    redisAdapterLog().logger.warn(
                        'identity fence release failed shellyID=%s',
                        shellyID,
                        {err}
                    );
                }
            }
        }
    };
}

// One warn per interval: during an outage every device fails its claim and renew.
const OWNERSHIP_ERROR_LOG_INTERVAL_MS = 10_000;

export function makeRedisDeviceOwnership(
    log: CategoryLogger,
    recorder: ObservabilityRecorder
): DeviceOwnershipPort {
    let claimErrorsSinceLog = 0;
    let claimErrorLoggedAt = 0;
    let heartbeatErrorsSinceLog = 0;
    let heartbeatErrorLoggedAt = 0;

    return {
        async claim(lease, ttlMs): Promise<DeviceOwnershipClaim> {
            const {coordination} = getSharedRedis();
            try {
                const claimed = await coordination.eval(
                    CLAIM_DEVICE_LUA,
                    2,
                    ownershipKey(lease.shellyID),
                    identityFenceKey(lease.shellyID),
                    `${lease.ownerId}:`,
                    ownershipToken(lease),
                    String(ttlMs),
                    lease.ownerId
                );
                return Number(claimed) === 1 ? 'claimed' : 'taken';
            } catch (err) {
                recorder.incrementLabeledCounter(
                    'device_ownership_errors_total',
                    {op: 'claim'}
                );
                claimErrorsSinceLog += 1;
                const now = Date.now();
                if (
                    now - claimErrorLoggedAt >=
                    OWNERSHIP_ERROR_LOG_INTERVAL_MS
                ) {
                    log.warn(
                        'ownership claim failed for %d device(s), refusing them until Redis answers',
                        claimErrorsSinceLog,
                        {err}
                    );
                    claimErrorsSinceLog = 0;
                    claimErrorLoggedAt = now;
                } else {
                    log.debug('claim failed shellyID=%s', lease.shellyID, {
                        err
                    });
                }
                return 'unknown';
            }
        },
        async heartbeatMany(
            leases,
            ttlMs,
            reclaimMissing = false
        ): Promise<readonly DeviceOwnershipRenewal[]> {
            if (leases.length === 0) return [];
            const {coordination} = getSharedRedis();
            // One pipeline is one socket write for the batch; each eval keeps its own token check and result.
            const pipeline = coordination.pipeline();
            for (const lease of leases) {
                const token = ownershipToken(lease);
                if (reclaimMissing) {
                    // Claim with this exact token renews or re-sets only this lease's key.
                    pipeline.eval(
                        CLAIM_DEVICE_LUA,
                        2,
                        ownershipKey(lease.shellyID),
                        identityFenceKey(lease.shellyID),
                        token,
                        token,
                        String(ttlMs),
                        token
                    );
                } else {
                    pipeline.eval(
                        RENEW_LUA,
                        1,
                        ownershipKey(lease.shellyID),
                        token,
                        String(ttlMs)
                    );
                }
            }
            let results: [Error | null, unknown][] | null;
            try {
                results = await pipeline.exec();
            } catch (error) {
                results = leases.map(() => [error as Error, null]);
            }
            const outcomes = leases.map((_, i) => {
                const [error, renewed] = results?.[i] ?? [
                    new Error(
                        'incomplete ownership heartbeat pipeline response'
                    ),
                    null
                ];
                if (error) return {renewal: 'unknown', error} as const;
                return {
                    renewal: Number(renewed) === 1 ? 'held' : 'lost'
                } as const;
            });
            const errors = outcomes.filter((outcome) => 'error' in outcome);
            if (errors.length > 0) {
                recorder.incrementLabeledCounter(
                    'device_ownership_errors_total',
                    {op: 'renew'},
                    errors.length
                );
                heartbeatErrorsSinceLog += errors.length;
                const now = Date.now();
                if (
                    now - heartbeatErrorLoggedAt >=
                    OWNERSHIP_ERROR_LOG_INTERVAL_MS
                ) {
                    log.warn(
                        'ownership heartbeat had %d Redis error(s) since the last warn: %s',
                        heartbeatErrorsSinceLog,
                        errors[0].error
                    );
                    heartbeatErrorsSinceLog = 0;
                    heartbeatErrorLoggedAt = now;
                }
            }
            return outcomes.map((outcome) => outcome.renewal);
        },
        async release(lease): Promise<void> {
            const {coordination} = getSharedRedis();
            try {
                await coordination.eval(
                    RELEASE_LUA,
                    1,
                    ownershipKey(lease.shellyID),
                    ownershipToken(lease)
                );
            } catch (err) {
                recorder.incrementLabeledCounter(
                    'device_ownership_errors_total',
                    {op: 'release'}
                );
                log.warn('release failed shellyID=%s', lease.shellyID, {err});
            }
        },
        async owner(shellyID: string): Promise<string | null> {
            const {coordination} = getSharedRedis();
            try {
                const res = await coordination.get(ownershipKey(shellyID));
                return res === null ? null : ownershipOwner(res);
            } catch (err) {
                recorder.incrementLabeledCounter(
                    'device_ownership_errors_total',
                    {op: 'lookup'}
                );
                log.warn('owner lookup failed shellyID=%s', shellyID, {err});
                return null;
            }
        }
    };
}

const exportOwnershipKey = (filename: string) =>
    `${tuning.redis.keyPrefix}:export-owner:${filename}`;

export const redisExportOwnership: ExportOwnershipPort = {
    // Throws on failure so the caller never returns a dead download URL.
    async set(filename: string, userId: string, ttlSec: number): Promise<void> {
        await setOwnedRedisString(exportOwnershipKey(filename), userId, ttlSec);
    },
    async get(filename: string): Promise<string | null> {
        const {cmd} = getSharedRedis();
        try {
            return (await cmd.get(exportOwnershipKey(filename))) ?? null;
        } catch (err) {
            redisAdapterLog().logger.warn(
                'export-owner get failed file=%s',
                filename,
                {err}
            );
            return null;
        }
    },
    async delete(filename: string): Promise<void> {
        const {cmd} = getSharedRedis();
        await cmd.del(exportOwnershipKey(filename));
    }
};

const uploadTicketKey = (token: string) =>
    `${tuning.redis.keyPrefix}:upload-ticket:${token}`;

export const redisUploadTickets: UploadTicketPort = {
    async set(token: string, value: string, ttlSec: number): Promise<void> {
        await setOwnedRedisString(uploadTicketKey(token), value, ttlSec);
    },
    async consume(token: string): Promise<string | null> {
        const {cmd} = getSharedRedis();
        try {
            const result = await cmd.eval(
                "local v=redis.call('GET', KEYS[1]); if v then redis.call('DEL', KEYS[1]); end; return v",
                1,
                uploadTicketKey(token)
            );
            return typeof result === 'string' ? result : null;
        } catch (err) {
            redisAdapterLog().logger.warn('upload-ticket consume failed', {
                err
            });
            return null;
        }
    }
};

const uploadSessionKey = (sessionId: string) =>
    `${tuning.redis.keyPrefix}:upload-session:${sessionId}`;

export const redisUploadSessions: UploadSessionPort = {
    async set(sessionId: string, value: string, ttlSec: number): Promise<void> {
        await setOwnedRedisString(uploadSessionKey(sessionId), value, ttlSec);
    },
    async get(sessionId: string): Promise<string | null> {
        const {cmd} = getSharedRedis();
        try {
            return (await cmd.get(uploadSessionKey(sessionId))) ?? null;
        } catch (err) {
            redisAdapterLog().logger.warn('upload-session get failed', {err});
            return null;
        }
    },
    async delete(sessionId: string): Promise<void> {
        const {cmd} = getSharedRedis();
        await cmd.del(uploadSessionKey(sessionId));
    }
};

const deviceGuiSessionKey = (sessionId: string) =>
    `${tuning.redis.keyPrefix}:device-gui-session:${sessionId}`;
const deviceGuiAttestationKey = (sessionId: string) =>
    `${tuning.redis.keyPrefix}:device-gui-attestation:${sessionId}`;
const deviceGuiSlotKey = (slotId: string) =>
    `${tuning.redis.keyPrefix}:device-gui-slot:${slotId}`;
const deviceGuiSessionIndexKey = () =>
    `${tuning.redis.keyPrefix}:device-gui-session-index`;
const DEVICE_GUI_SESSION_MAX = 10_000;
const DEVICE_GUI_CREATE_LUA = `
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', ARGV[4])
local old = redis.call('GET', KEYS[3]) or ''
if old ~= '' then
  redis.call('DEL', ARGV[6] .. old)
  redis.call('DEL', ARGV[8] .. old)
  redis.call('ZREM', KEYS[2], old)
end
if redis.call('ZCARD', KEYS[2]) >= tonumber(ARGV[3]) then return '__capacity__' end
redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
redis.call('ZADD', KEYS[2], ARGV[5], ARGV[7])
redis.call('SET', KEYS[3], ARGV[7], 'EX', ARGV[2])
return old
`.trim();

export const redisDeviceGuiSessions: DeviceGuiSessionPort = {
    async create(input): Promise<string | null> {
        const {cmd} = getSharedRedis();
        const now = Date.now();
        const created = await evalOrganizationWrite(
            cmd,
            serializedOrganization(input.session),
            DEVICE_GUI_CREATE_LUA,
            3,
            deviceGuiSessionKey(input.sessionId),
            deviceGuiSessionIndexKey(),
            deviceGuiSlotKey(input.slotId),
            input.session,
            input.ttlSec,
            DEVICE_GUI_SESSION_MAX,
            now,
            now + input.ttlSec * 1000,
            `${tuning.redis.keyPrefix}:device-gui-session:`,
            input.sessionId,
            `${tuning.redis.keyPrefix}:device-gui-attestation:`
        );
        if (created === '__capacity__') {
            throw new Error('Device GUI session capacity reached');
        }
        return typeof created === 'string' && created.length > 0
            ? created
            : null;
    },
    async get(sessionId): Promise<string | null> {
        const {cmd} = getSharedRedis();
        return (await cmd.get(deviceGuiSessionKey(sessionId))) ?? null;
    },
    async isAttested(sessionId): Promise<boolean> {
        const {cmd} = getSharedRedis();
        return (await cmd.exists(deviceGuiAttestationKey(sessionId))) === 1;
    },
    async markAttested(sessionId, ttlSec): Promise<void> {
        const {cmd} = getSharedRedis();
        await cmd.set(deviceGuiAttestationKey(sessionId), '1', 'EX', ttlSec);
    },
    async delete(sessionId): Promise<void> {
        const {cmd} = getSharedRedis();
        const pipeline = cmd.multi();
        pipeline.del(deviceGuiSessionKey(sessionId));
        pipeline.del(deviceGuiAttestationKey(sessionId));
        pipeline.zrem(deviceGuiSessionIndexKey(), sessionId);
        await pipeline.exec();
    },
    async publishRevoked(sessionId): Promise<void> {
        await getSharedPubSub().publish(
            deviceGuiRevocationChannel(),
            sessionId
        );
    },
    async onRevoked(handler): Promise<void> {
        await getSharedPubSub().subscribe(
            deviceGuiRevocationChannel(),
            (_channel, sessionId) => {
                if (/^[a-f0-9]{24}$/.test(sessionId)) handler(sessionId);
            }
        );
    }
};

const editorSessionKeyPrefix = () =>
    `${tuning.redis.keyPrefix}:node-red-editor-session:`;
const editorSessionIndexKey = (userId: string) =>
    `${tuning.redis.keyPrefix}:node-red-editor-user:${userId}`;
// The index is scored by creation time; a session never outlives the max age,
// so older members are dead and pruned on the way.
const EDITOR_SESSION_PUT_LUA = `
redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])
redis.call('ZADD', KEYS[2], ARGV[4], ARGV[3])
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', '(' .. ARGV[7])
redis.call('PEXPIRE', KEYS[2], ARGV[8])
local excess = redis.call('ZCARD', KEYS[2]) - tonumber(ARGV[5])
if excess > 0 then
  local old = redis.call('ZRANGE', KEYS[2], 0, excess - 1)
  for _, member in ipairs(old) do redis.call('DEL', ARGV[6] .. member) end
  redis.call('ZREMRANGEBYRANK', KEYS[2], 0, excess - 1)
end
return 1
`.trim();
const EDITOR_SESSION_DELETE_USER_LUA = `
local members = redis.call('ZRANGE', KEYS[1], 0, -1)
for _, member in ipairs(members) do redis.call('DEL', ARGV[1] .. member) end
redis.call('DEL', KEYS[1])
return #members
`.trim();

function parseEditorSession(
    raw: string | null
): NodeRedEditorSessionRecord | null {
    if (raw === null) return null;
    const record = JSON.parse(raw) as Partial<NodeRedEditorSessionRecord>;
    if (
        typeof record.userId !== 'string' ||
        typeof record.organizationId !== 'string' ||
        typeof record.maxExpiresAt !== 'number' ||
        typeof record.principal !== 'object'
    ) {
        redisAdapterLog().logger.warn(
            'discarding a malformed Node-RED editor session record'
        );
        return null;
    }
    return record as NodeRedEditorSessionRecord;
}

export const redisNodeRedEditorSessions: NodeRedEditorSessionPort = {
    async put({key, record, ttlMs, perUserMax}) {
        const {cmd} = getSharedRedis();
        const maxAgeMs = Math.max(
            record.maxExpiresAt - record.createdAt,
            ttlMs
        );
        await evalOrganizationWrite(
            cmd,
            record.organizationId,
            EDITOR_SESSION_PUT_LUA,
            2,
            `${editorSessionKeyPrefix()}${key}`,
            editorSessionIndexKey(record.userId!),
            JSON.stringify(record),
            ttlMs,
            key,
            record.createdAt,
            perUserMax,
            editorSessionKeyPrefix(),
            Date.now() - maxAgeMs,
            maxAgeMs
        );
    },
    async get(key) {
        const {cmd} = getSharedRedis();
        return parseEditorSession(
            await cmd.get(`${editorSessionKeyPrefix()}${key}`)
        );
    },
    async delete(key) {
        const {cmd} = getSharedRedis();
        const sessionKey = `${editorSessionKeyPrefix()}${key}`;
        const record = parseEditorSession(await cmd.get(sessionKey));
        const pipeline = cmd.multi();
        pipeline.del(sessionKey);
        if (record) pipeline.zrem(editorSessionIndexKey(record.userId!), key);
        await pipeline.exec();
    },
    async deleteForUser(userId) {
        const {cmd} = getSharedRedis();
        const deleted = await cmd.eval(
            EDITOR_SESSION_DELETE_USER_LUA,
            1,
            editorSessionIndexKey(userId),
            editorSessionKeyPrefix()
        );
        return Number(deleted);
    }
};

const shadowKey = (shellyID: string) =>
    `${tuning.redis.keyPrefix}:device:${shellyID}:latest`;

export function makeRedisDeviceShadow(
    recorder: ObservabilityRecorder
): DeviceShadowPort {
    return {
        async write(
            shellyID: string,
            fields: Record<string, string>,
            ttlMs: number
        ): Promise<void> {
            if (Object.keys(fields).length === 0) return;
            const {cmd} = getSharedRedis();
            try {
                const key = shadowKey(shellyID);
                await evalOrganizationWrite(
                    cmd,
                    fields.organizationId ?? null,
                    "local fields=cjson.decode(ARGV[1]); for key,value in pairs(fields) do redis.call('HSET',KEYS[1],key,value) end redis.call('PEXPIRE',KEYS[1],ARGV[2]); return 1",
                    1,
                    key,
                    JSON.stringify(fields),
                    ttlMs
                );
            } catch (err) {
                recorder.incrementCounter('device_shadow_errors_total');
                redisAdapterLog().logger.warn(
                    'shadow write failed shellyID=%s',
                    shellyID,
                    {err}
                );
            }
        },
        async read(shellyID: string): Promise<Record<string, string> | null> {
            const {cmd} = getSharedRedis();
            try {
                const out = await cmd.hgetall(shadowKey(shellyID));
                return out && Object.keys(out).length > 0 ? out : null;
            } catch (err) {
                recorder.incrementCounter('device_shadow_errors_total');
                redisAdapterLog().logger.warn(
                    'shadow read failed shellyID=%s',
                    shellyID,
                    {err}
                );
                return null;
            }
        },
        async drop(shellyID: string): Promise<void> {
            const {cmd} = getSharedRedis();
            try {
                await cmd.del(shadowKey(shellyID));
            } catch (err) {
                recorder.incrementCounter('device_shadow_errors_total');
                redisAdapterLog().logger.warn(
                    'shadow drop failed shellyID=%s',
                    shellyID,
                    {err}
                );
            }
        }
    };
}

// Per-org HASH (field=shellyID). The key carries a TTL refreshed on
// every write; the in-JSON expiresAt lets one quiet device expire while
// noisier siblings keep the key alive.
// Ceiling for a sleeper's extended TTL, so a device reporting a huge wakeup
// period can't pin its waiting-room entry indefinitely.
const WAITING_MAX_TTL_MS = 24 * 60 * 60 * 1000;

const waitingTtlMsFor = (entry: {wakeupPeriodSec?: number}): number =>
    waitingEntryTtlMs(
        entry.wakeupPeriodSec,
        tuning.waitingRoom.redisTtlSec * 1000,
        WAITING_MAX_TTL_MS
    );

const waitingKey = (organizationId: string) =>
    `${tuning.redis.keyPrefix}:waitingroom:${organizationId}`;

const rejectedKey = (organizationId: string, shellyID: string) =>
    `${tuning.redis.keyPrefix}:waitingroom-rejected:${organizationId}:${shellyID}`;

// Atomic HGET+HDEL: only one concurrent caller wins the field.
const WAITING_CLAIM_LUA = `
local v = redis.call('HGET', KEYS[1], ARGV[1])
if v == false then return false end
redis.call('HDEL', KEYS[1], ARGV[1])
return v
`.trim();

// Refuses a new field once the hash holds `cap`; existing fields refresh.
const WAITING_UPSERT_LUA = `
local cap = tonumber(ARGV[3])
if redis.call('HEXISTS', KEYS[1], ARGV[1]) == 0 and redis.call('HLEN', KEYS[1]) >= cap then
  return 0
end
redis.call('HSET', KEYS[1], ARGV[1], ARGV[2])
redis.call('PEXPIRE', KEYS[1], ARGV[4])
return 1
`.trim();

// Refresh only an existing field.
const WAITING_HEARTBEAT_LUA = `
if redis.call('HEXISTS', KEYS[1], ARGV[1]) == 0 then return 0 end
redis.call('HSET', KEYS[1], ARGV[1], ARGV[2])
redis.call('PEXPIRE', KEYS[1], ARGV[3])
return 1
`.trim();

// Read-mutate-write that writes only if the field still exists, so a claim
// landing mid-update can't resurrect a removed entry.
async function updateExistingEntry(
    organizationId: string,
    shellyID: string,
    mutate: (entry: WaitingEntry & {expiresAt: number}) => void
): Promise<boolean> {
    const {cmd} = getSharedRedis();
    const key = waitingKey(organizationId);
    const raw = await cmd.hget(key, shellyID);
    if (!raw) return false;
    const entry = parseWaitingEntry(raw);
    if (!entry || !isLive(entry, Date.now())) return false;
    mutate(entry);
    const ttlMs = waitingTtlMsFor(entry);
    entry.lastSeenAt = Date.now();
    entry.expiresAt = entry.lastSeenAt + ttlMs;
    await evalOrganizationWrite(
        cmd,
        organizationId,
        WAITING_HEARTBEAT_LUA,
        1,
        key,
        shellyID,
        JSON.stringify(entry),
        String(ttlMs)
    );
    return true;
}

function isLive(entry: WaitingEntry & {expiresAt: number}, nowMs: number) {
    return entry.expiresAt > nowMs;
}

function parseWaitingEntry(
    raw: string
): (WaitingEntry & {expiresAt: number}) | null {
    try {
        return JSON.parse(raw) as WaitingEntry & {expiresAt: number};
    } catch {
        return null;
    }
}

export const redisWaitingStorePort: WaitingStorePort = {
    async upsert(entry: WaitingEntry): Promise<boolean> {
        const {cmd} = getSharedRedis();
        const ttlMs = waitingTtlMsFor(entry);
        const stored = {...entry, expiresAt: Date.now() + ttlMs};
        const res = (await evalOrganizationWrite(
            cmd,
            entry.organizationId,
            WAITING_UPSERT_LUA,
            1,
            waitingKey(entry.organizationId),
            entry.shellyID,
            JSON.stringify(stored),
            String(tuning.waitingRoom.maxPerOrg),
            String(ttlMs)
        )) as number;
        return res === 1;
    },
    async get(
        organizationId: string,
        shellyID: string
    ): Promise<WaitingEntry | null> {
        const {cmd} = getSharedRedis();
        const raw = await cmd.hget(waitingKey(organizationId), shellyID);
        if (!raw) return null;
        const entry = parseWaitingEntry(raw);
        if (!entry || !isLive(entry, Date.now())) return null;
        const {expiresAt: _drop, ...rest} = entry;
        return rest;
    },
    async restoreClaimed(entry: WaitingEntry): Promise<void> {
        const {cmd} = getSharedRedis();
        const key = waitingKey(entry.organizationId);
        const ttlMs = waitingTtlMsFor(entry);
        const stored = {...entry, expiresAt: Date.now() + ttlMs};
        await evalOrganizationWrite(
            cmd,
            entry.organizationId,
            "redis.call('HSET',KEYS[1],ARGV[1],ARGV[2]); redis.call('PEXPIRE',KEYS[1],ARGV[3]); return 1",
            1,
            key,
            entry.shellyID,
            JSON.stringify(stored),
            ttlMs
        );
    },
    async isPending(
        organizationId: string,
        shellyID: string
    ): Promise<boolean> {
        const {cmd} = getSharedRedis();
        const raw = await cmd.hget(waitingKey(organizationId), shellyID);
        if (!raw) return false;
        const entry = parseWaitingEntry(raw);
        return entry !== null && isLive(entry, Date.now());
    },
    async heartbeat(organizationId: string, shellyID: string): Promise<void> {
        await updateExistingEntry(organizationId, shellyID, () => {});
    },
    async mergeStatus(
        organizationId: string,
        shellyID: string,
        status: Record<string, unknown>
    ): Promise<boolean> {
        // Deep merge: a partial enrichment (e.g. sys without device) must top
        // up the stored status, not replace sys and wipe device.model/ver.
        return updateExistingEntry(organizationId, shellyID, (entry) => {
            entry.jdoc = mergeStatusObjects(entry.jdoc, status);
            // A late status (e.g. NotifyStatus-first device) can be the first to
            // reveal the wake interval — pick it up so the TTL extends.
            entry.wakeupPeriodSec =
                wakeupPeriodFromStatus(entry.jdoc) ?? entry.wakeupPeriodSec;
        });
    },
    async listByOrg(organizationId: string): Promise<WaitingEntry[]> {
        const {cmd} = getSharedRedis();
        const map = await cmd.hgetall(waitingKey(organizationId));
        const now = Date.now();
        const out: WaitingEntry[] = [];
        for (const raw of Object.values(map)) {
            const entry = parseWaitingEntry(raw);
            if (entry && isLive(entry, now)) {
                const {expiresAt: _drop, ...rest} = entry;
                out.push(rest);
            }
        }
        return out;
    },
    async countByOrg(organizationId: string): Promise<number> {
        return (await this.listByOrg(organizationId)).length;
    },
    async claim(
        organizationId: string,
        shellyID: string
    ): Promise<WaitingEntry | null> {
        const {cmd} = getSharedRedis();
        const res = await cmd.eval(
            WAITING_CLAIM_LUA,
            1,
            waitingKey(organizationId),
            shellyID
        );
        if (typeof res !== 'string') return null;
        const entry = parseWaitingEntry(res);
        if (!entry || !isLive(entry, Date.now())) return null;
        const {expiresAt: _drop, ...rest} = entry;
        return rest;
    },
    async remove(organizationId: string, shellyID: string): Promise<void> {
        const {cmd} = getSharedRedis();
        await cmd.hdel(waitingKey(organizationId), shellyID);
    },
    async markRejected(
        organizationId: string,
        shellyID: string,
        ttlSec: number
    ): Promise<void> {
        const {cmd} = getSharedRedis();
        await cmd.set(rejectedKey(organizationId, shellyID), '1', 'EX', ttlSec);
    },
    async isRejected(
        organizationId: string,
        shellyID: string
    ): Promise<boolean> {
        const {cmd} = getSharedRedis();
        const res = await cmd.get(rejectedKey(organizationId, shellyID));
        return res !== null;
    }
};

const bulkAcceptKey = (organizationId: string, jobId: string) =>
    `${tuning.redis.keyPrefix}:bulkaccept:${organizationId}:${jobId}`;

const bulkAcceptFailedKey = (organizationId: string, jobId: string) =>
    `${bulkAcceptKey(organizationId, jobId)}:failed`;

const bulkAcceptCancelKey = (organizationId: string, jobId: string) =>
    `${tuning.redis.keyPrefix}:bulkaccept-cancel:${organizationId}:${jobId}`;

export const redisBulkAcceptJobStorePort: BulkAcceptJobStorePort = {
    async set(record: BulkAcceptJobRecord, ttlSec: number): Promise<void> {
        const {cmd} = getSharedRedis();
        const key = bulkAcceptKey(record.organizationId, record.jobId);
        const failedKey = bulkAcceptFailedKey(
            record.organizationId,
            record.jobId
        );
        await evalOrganizationWrite(
            cmd,
            record.organizationId,
            `
redis.call('DEL',KEYS[2])
local values = cjson.decode(ARGV[1])
for key, value in pairs(values) do redis.call('HSET',KEYS[1],key,tostring(value)) end
redis.call('EXPIRE',KEYS[1],ARGV[2])
local failures = cjson.decode(ARGV[3])
for _, value in ipairs(failures) do redis.call('RPUSH',KEYS[2],value) end
if #failures > 0 then redis.call('EXPIRE',KEYS[2],ARGV[2]) end
return 1`,
            2,
            key,
            failedKey,
            JSON.stringify({...record, failed: undefined}),
            ttlSec,
            JSON.stringify(record.failed)
        );
    },
    async recordProgress(ref, progress, ttlSec): Promise<void> {
        const {cmd} = getSharedRedis();
        const key = bulkAcceptKey(ref.organizationId, ref.jobId);
        const failedKey = bulkAcceptFailedKey(ref.organizationId, ref.jobId);
        await evalOrganizationWrite(
            cmd,
            ref.organizationId,
            `
redis.call('HINCRBY',KEYS[1],'processed',ARGV[1])
redis.call('HINCRBY',KEYS[1],'accepted',ARGV[2])
redis.call('HSET',KEYS[1],'updatedAt',ARGV[3])
redis.call('EXPIRE',KEYS[1],ARGV[4])
for _, value in ipairs(cjson.decode(ARGV[5])) do redis.call('RPUSH',KEYS[2],value) end
if redis.call('EXISTS',KEYS[2]) == 1 then redis.call('EXPIRE',KEYS[2],ARGV[4]) end
return 1`,
            2,
            key,
            failedKey,
            progress.processed,
            progress.accepted,
            progress.updatedAt,
            ttlSec,
            JSON.stringify(progress.failed)
        );
    },
    async get(
        organizationId: string,
        jobId: string
    ): Promise<BulkAcceptJobRecord | null> {
        const {cmd} = getSharedRedis();
        const key = bulkAcceptKey(organizationId, jobId);
        const keyType = await cmd.type(key);
        if (keyType === 'none') return null;
        if (keyType === 'string') {
            const raw = await cmd.get(key);
            if (!raw) return null;
            try {
                return JSON.parse(raw) as BulkAcceptJobRecord;
            } catch {
                return null;
            }
        }
        if (keyType !== 'hash') return null;
        const [fields, failed] = await Promise.all([
            cmd.hgetall(key),
            cmd.lrange(bulkAcceptFailedKey(organizationId, jobId), 0, -1)
        ]);
        if (!fields.jobId) return null;
        return {
            jobId: fields.jobId,
            organizationId: fields.organizationId,
            total: Number(fields.total ?? 0),
            processed: Number(fields.processed ?? 0),
            accepted: Number(fields.accepted ?? 0),
            failed,
            state: fields.state as BulkAcceptJobRecord['state'],
            startedAt: Number(fields.startedAt ?? 0),
            updatedAt: Number(fields.updatedAt ?? 0)
        };
    },
    async markCancel(
        organizationId: string,
        jobId: string,
        ttlSec: number
    ): Promise<void> {
        const {cmd} = getSharedRedis();
        await evalOrganizationWrite(
            cmd,
            organizationId,
            "return redis.call('SET',KEYS[1],'1','EX',ARGV[1])",
            1,
            bulkAcceptCancelKey(organizationId, jobId),
            ttlSec
        );
    },
    async isCancelRequested(
        organizationId: string,
        jobId: string
    ): Promise<boolean> {
        const {cmd} = getSharedRedis();
        const res = await cmd.get(bulkAcceptCancelKey(organizationId, jobId));
        return res !== null;
    }
};

const emSyncDownloadsKey = () => `${tuning.redis.keyPrefix}:emsync:downloads`;

// Captured tenant ownership keeps a late progress update out of a new owner.
export const redisEmSyncDownloads: EmSyncDownloadsPort = {
    async set(deviceId, download) {
        await evalOrganizationWrite(
            getSharedRedis().cmd,
            download.organizationId,
            "return redis.call('HSET',KEYS[1],ARGV[1],ARGV[2])",
            1,
            emSyncDownloadsKey(),
            String(deviceId),
            JSON.stringify(download)
        );
    },
    async drop(deviceId) {
        await getSharedRedis().cmd.hdel(emSyncDownloadsKey(), String(deviceId));
    },
    async readAll() {
        const raw = await getSharedRedis().cmd.hgetall(emSyncDownloadsKey());
        const out = new Map<number, EmSyncDownload>();
        for (const [field, value] of Object.entries(raw)) {
            const deviceId = Number(field);
            const parsed = value.startsWith('{')
                ? (JSON.parse(value) as EmSyncDownload)
                : undefined;
            const [toS, movedAtMs] = parsed
                ? [parsed.toS, parsed.movedAtMs]
                : value.split(':').map(Number);
            if (
                Number.isInteger(deviceId) &&
                Number.isFinite(toS) &&
                Number.isFinite(movedAtMs)
            ) {
                out.set(deviceId, {
                    toS,
                    movedAtMs,
                    ...(parsed?.organizationId
                        ? {organizationId: parsed.organizationId}
                        : {})
                });
            }
        }
        return out;
    }
};

export const redisOrganizationDeletionStreams: OrganizationDeletionStreamsPort =
    {
        async listReportFiles(organizationId) {
            return listOrganizationReportFiles(organizationId);
        },
        async listTemporaryFirmwareArtifacts(organizationId) {
            return listOrganizationTemporaryFirmware(organizationId);
        },
        async listUploadSessionIds(organizationId) {
            return listOrganizationUploadSessions(organizationId);
        },
        async installFence({organizationId, generation}) {
            if (!organizationId || !generation)
                throw new Error('organization_stream_invalid_fence');
            await getSharedRedis().cmd.eval(
                `
            local previous = redis.call('HGET', KEYS[1], ARGV[1])
            if previous and previous ~= ARGV[2] then return redis.error_reply('organization_stream_fence_generation_conflict') end
            redis.call('HSET', KEYS[1], ARGV[1], ARGV[2])
            redis.call('PERSIST', KEYS[1])
            return 1
        `,
                1,
                organizationDeletionFenceKey(),
                organizationId,
                generation
            );
        },
        async isFenced(organizationId) {
            return (
                (await getSharedRedis().cmd.hexists(
                    organizationDeletionFenceKey(),
                    organizationId
                )) === 1
            );
        },
        async purge(scope) {
            await assertRedisCleanup(scope);
            await redisOrganizationDeletionStreams.installFence(scope);
            const keys = [
                ...Array.from(
                    {length: tuning.ingest.lanes},
                    (_, index) => `${tuning.ingest.streamPrefix}:${index}`
                ),
                tuning.status.streamKey,
                tuning.deviceSnapshot.streamKey,
                tuning.sensorCapture.streamKey,
                tuning.deviceEvents.streamKey,
                tuning.energy.emSyncStreamKey,
                tuning.energy.emStatsOverflowStreamKey,
                tuning.audit.overflowStreamKey,
                `${tuning.redis.keyPrefix}:ingress-audit-stream`
            ];
            for (const key of new Set(keys)) {
                const ledger =
                    key === tuning.energy.emSyncStreamKey
                        ? {
                              ledgerKey: `${key}:ledger`,
                              bytesKey: `${key}:bytes`,
                              sharedKey: `${key}:keysets`
                          }
                        : undefined;
                await new RedisStream(getSharedRedis().cmd, key, {
                    byteLedger: ledger
                }).purgeOrganization(scope);
            }
            await scanRedisKeys(
                getSharedRedis().cmd,
                `${tuning.ws.streamPrefix}*`,
                async (key) => {
                    const redis = getSharedRedis().cmd;
                    if ((await redis.type(key)) !== 'stream') return;
                    const entries = await redis.xrange(
                        key,
                        '-',
                        '+',
                        'COUNT',
                        1
                    );
                    if (!entries.length) return;
                    const fields = Object.fromEntries(
                        Array.from(
                            {length: entries[0][1].length / 2},
                            (_, index) => [
                                entries[0][1][index * 2],
                                entries[0][1][index * 2 + 1]
                            ]
                        )
                    );
                    if (!fields.organizationId)
                        throw new Error(
                            'organization_redis_legacy_ownership_ambiguous'
                        );
                    await new RedisStream(redis, key).purgeOrganization(
                        scope,
                        true
                    );
                },
                scope
            );
            for (const purge of RedisModulePortsSlot.peek()?.purges() ?? [])
                await purge(getSharedRedis().cmd, scope.organizationId, scope);
            await purgeOwnedRedisRecords(scope);
            await assertRedisCleanup(scope);
            return {verifiedAbsent: true};
        }
    };

function serializedOrganization(raw: string): string | null {
    try {
        const value = JSON.parse(raw);
        return (
            value?.organizationId ??
            value?.organization_id ??
            value?.owner?.organizationId ??
            value?.principal?.organizationId ??
            null
        );
    } catch {
        return null;
    }
}

async function setOwnedRedisString(
    key: string,
    value: string,
    ttlSec?: number
): Promise<void> {
    const redis = getSharedRedis().cmd;
    if (key === `${tuning.redis.keyPrefix}:client-device-usage:v1`) {
        await redis.eval(
            FILTER_USAGE_LUA,
            2,
            key,
            organizationDeletionFenceKey(),
            value,
            String(ttlSec ?? 0)
        );
        return;
    }
    await evalOrganizationWrite(
        redis,
        serializedOrganization(value),
        "if tonumber(ARGV[2]) > 0 then return redis.call('SET',KEYS[1],ARGV[1],'EX',ARGV[2]) end return redis.call('SET',KEYS[1],ARGV[1])",
        1,
        key,
        value,
        String(ttlSec ?? 0)
    );
}

const FILTER_USAGE_LUA = `
local raw = ARGV[1]
if raw == '' then raw = redis.call('GET',KEYS[1]) end
if not raw then return 0 end
local value = cjson.decode(raw)
local rows = {}
for _, row in ipairs(value.rows or {}) do
  if redis.call('HEXISTS',KEYS[2],row.clientId) == 0 then rows[#rows+1] = cjson.encode(row) end
end
value.rows = nil
local header = cjson.encode(value)
header = string.sub(header,1,#header-1)
if header ~= '{' then header = header .. ',' end
local encoded = header .. '"rows":[' .. table.concat(rows,',') .. ']}'
if ARGV[2] == 'preserve' then
  local ttl = redis.call('PTTL',KEYS[1])
  if ttl > 0 then redis.call('SET',KEYS[1],encoded,'PX',ttl) else redis.call('SET',KEYS[1],encoded) end
elseif tonumber(ARGV[2]) > 0 then redis.call('SET',KEYS[1],encoded,'EX',ARGV[2])
else redis.call('SET',KEYS[1],encoded) end
return 1
`;

async function listOrganizationUploadSessions(
    organizationId: string
): Promise<string[]> {
    const redis = getSharedRedis().cmd;
    const prefix = `${tuning.redis.keyPrefix}:upload-session:`;
    const ids: string[] = [];
    await scanRedisKeys(redis, `${prefix}*`, async (key) => {
        const raw = await redis.get(key);
        if (raw && serializedOrganization(raw) === organizationId)
            ids.push(key.slice(prefix.length));
    });
    return ids;
}

async function purgeOwnedRedisRecords(
    scope: {
        organizationId: string;
        externalIds: readonly string[];
        deviceIds: readonly number[];
        temporaryFirmwarePaths?: readonly string[];
        reportFilePaths?: readonly string[];
    } & RedisCleanupCheckpoint
): Promise<void> {
    const redis = getSharedRedis().cmd;
    const prefix = tuning.redis.keyPrefix;
    const org = scope.organizationId;
    const ownedPrefixes = [
        `${prefix}:blu-route:${org}:`,
        `${prefix}:blu-telemetry-packet:${org}:`,
        `${prefix}:waitingroom-rejected:${org}:`,
        `${prefix}:bulkaccept:${org}:`,
        `${prefix}:bulkaccept-failed:${org}:`,
        `${prefix}:bulkaccept-cancel:${org}:`,
        `${tuning.device.eventReplayCacheKeyPrefix}:${org}:`,
        `${prefix}:upload-open:{o:${org}}:`
    ];
    const reportFiles = await listOrganizationReportFiles(org, scope);
    const verifiedReportNames = new Set(
        (scope.reportFilePaths ?? []).map((file) => basename(file))
    );
    if (reportFiles.some((file) => !verifiedReportNames.has(file)))
        throw new Error('organization_redis_report_paths_required');
    const reportJobs = new Set<string>();
    await scanRedisKeys(
        redis,
        'export:job:*',
        async (key) => {
            const raw = await redis.get(key);
            if (!raw || serializedOrganization(raw) !== org) return;
            const job = JSON.parse(raw) as {jobId?: unknown};
            if (
                typeof job.jobId !== 'string' ||
                key !== `export:job:${job.jobId}`
            )
                throw new Error('organization_redis_invalid_owned_record');
            reportJobs.add(job.jobId);
        },
        scope
    );
    await scanRedisKeys(
        redis,
        'export:job:key:*',
        async (key) => {
            const jobId = await redis.get(key);
            if (jobId && reportJobs.has(jobId))
                await redisCleanupMutation(scope, () =>
                    redis.eval(
                        "if redis.call('GET',KEYS[1]) == ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0",
                        1,
                        key,
                        jobId
                    )
                );
        },
        scope
    );
    for (const jobId of reportJobs)
        await redisCleanupMutation(scope, () =>
            redis.del(`export:job:${jobId}:cancelled`)
        );
    const artifacts = await listOrganizationTemporaryFirmware(org, scope);
    if (artifacts.length && !scope.temporaryFirmwarePaths)
        throw new Error('organization_redis_temporary_firmware_paths_required');
    const firmwarePaths = new Set(scope.temporaryFirmwarePaths ?? []);
    await scanRedisKeys(
        redis,
        'firmware-download-token:*',
        async (key) => {
            const raw = await redis.get(key);
            if (!raw) return;
            const token = JSON.parse(raw) as {filePath?: string};
            if (token.filePath && firmwarePaths.has(token.filePath))
                await redisCleanupMutation(scope, () =>
                    redis.eval(
                        "if redis.call('GET',KEYS[1]) == ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0",
                        1,
                        key,
                        raw
                    )
                );
        },
        scope
    );
    await scanRedisKeys(
        redis,
        '*',
        async (key) => {
            if (
                key === `${prefix}:waitingroom:${org}` ||
                ownedPrefixes.some((owned) => key.startsWith(owned))
            ) {
                await redisCleanupMutation(scope, () => redis.del(key));
                return;
            }
            const payloadPrefixes = [
                `${prefix}:device-trust:`,
                `${prefix}:export-owner:`,
                `${prefix}:upload-ticket:`,
                `${prefix}:upload-session:`,
                `${prefix}:node-red-editor-session:`,
                `${prefix}:device-gui-session:`,
                'firmware-temp-artifact:',
                'export:job:'
            ];
            if (!payloadPrefixes.some((owned) => key.startsWith(owned))) return;
            if ((await redis.type(key)) !== 'string')
                throw new Error('organization_redis_invalid_owned_record');
            const raw = await redis.get(key);
            if (!raw || serializedOrganization(raw) !== org) return;
            await redisCleanupMutation(scope, () =>
                redis.eval(
                    "if redis.call('GET',KEYS[1]) == ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0",
                    1,
                    key,
                    raw
                )
            );
            const record = JSON.parse(raw) as {
                userId?: string;
                slotId?: string;
            };
            if (
                key.startsWith(`${prefix}:node-red-editor-session:`) &&
                record.userId
            )
                await redisCleanupMutation(scope, () =>
                    redis.zrem(
                        editorSessionIndexKey(record.userId!),
                        key.slice(editorSessionKeyPrefix().length)
                    )
                );
            if (key.startsWith(`${prefix}:device-gui-session:`)) {
                const id = key.slice(`${prefix}:device-gui-session:`.length);
                await redisCleanupMutation(scope, () =>
                    redis.zrem(deviceGuiSessionIndexKey(), id)
                );
                await redisCleanupMutation(scope, () =>
                    redis.del(deviceGuiAttestationKey(id))
                );
                if (record.slotId)
                    await redisCleanupMutation(scope, () =>
                        redis.del(deviceGuiSlotKey(record.slotId!))
                    );
            }
        },
        scope
    );
    await redisCleanupMutation(scope, () =>
        redis.eval(
            `
local size = redis.call('LLEN',KEYS[1])
if size > 100000 then return redis.error_reply('organization_redis_audit_bound_exceeded') end
local kept = {}
for _, raw in ipairs(redis.call('LRANGE',KEYS[1],0,-1)) do
  local ok, value = pcall(cjson.decode,raw)
  if not ok then return redis.error_reply('organization_redis_legacy_ownership_ambiguous') end
  if (value.organizationId or value.organization_id) ~= ARGV[1] then kept[#kept+1] = raw end
end
local ttl = redis.call('PTTL',KEYS[1])
redis.call('DEL',KEYS[1])
for i=1,#kept,100 do redis.call('RPUSH',KEYS[1],unpack(kept,i,math.min(i+99,#kept))) end
if ttl > 0 and #kept > 0 then redis.call('PEXPIRE',KEYS[1],ttl) end
return 1`,
            1,
            ingressAuditKey(),
            org
        )
    );
    const usageKey = `${prefix}:client-device-usage:v1`;
    await redisCleanupMutation(scope, () =>
        redis.eval(
            FILTER_USAGE_LUA,
            2,
            usageKey,
            organizationDeletionFenceKey(),
            '',
            'preserve'
        )
    );
    for (const id of scope.deviceIds) {
        const value = await redis.hget(emSyncDownloadsKey(), String(id));
        if (!value) continue;
        if (serializedOrganization(value) === org)
            await redisCleanupMutation(scope, () =>
                redis.hdel(emSyncDownloadsKey(), String(id))
            );
        else if (serializedOrganization(value) === null)
            await redisCleanupMutation(scope, () =>
                redis.hdel(emSyncDownloadsKey(), String(id))
            );
    }
    for (const externalId of scope.externalIds) {
        const shadow = await redis.hgetall(shadowKey(externalId));
        if (Object.keys(shadow).length) {
            if (!shadow.organizationId)
                throw new Error(
                    'organization_redis_legacy_ownership_ambiguous'
                );
            if (shadow.organizationId === org)
                await redisCleanupMutation(scope, () =>
                    redis.del(shadowKey(externalId))
                );
        }
    }
}

async function listOrganizationTemporaryFirmware(
    organizationId: string,
    scope: RedisCleanupCheckpoint = {}
): Promise<{artifactId: string; storageFileName: string}[]> {
    const redis = getSharedRedis().cmd;
    const artifacts: {artifactId: string; storageFileName: string}[] = [];
    await scanRedisKeys(
        redis,
        'firmware-temp-artifact:*',
        async (key) => {
            const raw = await redis.get(key);
            if (!raw || serializedOrganization(raw) !== organizationId) return;
            const record = JSON.parse(raw) as {
                artifactId?: unknown;
                storageFileName?: unknown;
            };
            if (
                typeof record.artifactId !== 'string' ||
                typeof record.storageFileName !== 'string'
            )
                throw new Error('organization_redis_invalid_owned_record');
            artifacts.push({
                artifactId: record.artifactId,
                storageFileName: record.storageFileName
            });
        },
        scope
    );
    return artifacts;
}

async function listOrganizationReportFiles(
    organizationId: string,
    scope: RedisCleanupCheckpoint = {}
): Promise<string[]> {
    const redis = getSharedRedis().cmd;
    const files = new Set<string>();
    const add = (value: unknown): void => {
        if (value === undefined || value === null) return;
        if (typeof value !== 'string')
            throw new Error('organization_redis_invalid_owned_record');
        const prefix = '/api/exports/download/';
        const filename = value.startsWith(prefix)
            ? decodeURIComponent(value.slice(prefix.length))
            : value;
        if (
            !filename ||
            basename(filename) !== filename ||
            filename.includes('\\') ||
            filename === '.' ||
            filename === '..' ||
            filename.includes('?') ||
            filename.includes('#')
        )
            throw new Error('organization_redis_invalid_report_reference');
        files.add(filename);
    };
    const ownerPrefix = `${tuning.redis.keyPrefix}:export-owner:`;
    await scanRedisKeys(
        redis,
        `${ownerPrefix}*`,
        async (key) => {
            const raw = await redis.get(key);
            if (raw && serializedOrganization(raw) === organizationId)
                add(key.slice(ownerPrefix.length));
        },
        scope
    );
    await scanRedisKeys(
        redis,
        'export:job:*',
        async (key) => {
            const raw = await redis.get(key);
            if (!raw || serializedOrganization(raw) !== organizationId) return;
            const job = JSON.parse(raw) as Record<string, unknown>;
            add(job.downloadUrl);
            add(job.htmlUrl);
            for (const section of [job.artifacts, job.manifest]) {
                if (!section || typeof section !== 'object') continue;
                const artifacts = section as Record<string, unknown>;
                for (const field of [
                    'dataCsvGz',
                    'summaryHtml',
                    'workbookXlsx',
                    'documentPdf'
                ])
                    add(artifacts[field]);
            }
        },
        scope
    );
    return [...files].sort();
}
