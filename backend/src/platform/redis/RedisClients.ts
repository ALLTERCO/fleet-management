// Shared ioredis clients. Confined import — other modules use the typed wrappers.
//
// Connection roles are kept separate on purpose:
//   - cmd      request-path commands, cache, gates (fast, non-blocking)
//   - coordination
//              safety-critical ownership leases, isolated from request traffic
//   - durableWrite
//              append-only data that must not compete with replaceable state
//   - telemetryWrite
//              replaceable snapshots and live status
//   - sub      pub/sub subscriber (cannot run normal commands)
//   - *Blocking one per XREADGROUP BLOCK loop, so a blocking read never
//              queues ahead of request-path commands on a shared connection.
import {Redis, type RedisOptions} from 'ioredis';

import {tuning} from '../config';
import {getLogger} from '../shared/services/logging/logger';
import {
    peekRedisClients,
    setRedisClients
} from './services/ports/redisClients.slot';

const RETRY_STEP_MS = 200;

export interface RedisClientsOptions {
    url: string;
}

export interface RedisClientTuning {
    commandTimeoutMs: number;
    connectTimeoutMs: number;
    subBackoffMaxMs: number;
}

// +-25% jitter so clients across tenants do not reconnect in lockstep.
export function redisRetryDelayMs(
    times: number,
    backoffMaxMs: number,
    random: number = Math.random()
): number {
    const base = Math.min(times * RETRY_STEP_MS, backoffMaxMs);
    return Math.max(1, Math.round(base * (0.75 + random * 0.5)));
}

export function buildRedisBaseOptions(
    settings: RedisClientTuning
): RedisOptions {
    const options: RedisOptions = {
        lazyConnect: false,
        enableReadyCheck: false,
        connectTimeout: settings.connectTimeoutMs,
        retryStrategy: (times) =>
            redisRetryDelayMs(times, settings.subBackoffMaxMs)
    };
    if (settings.commandTimeoutMs > 0) {
        options.commandTimeout = settings.commandTimeoutMs;
    }
    return options;
}

// Options for a dedicated blocking connection. Two rules that differ from the
// request path:
//   - maxRetriesPerRequest: null — a reconnect must resend the blocked read.
//   - NO commandTimeout — a timeout shorter than the BLOCK window would abort a
//     healthy blocking read (em-sync blocks 2s; a 1s timeout would kill it).
export function buildBlockingRedisOptions(
    settings: RedisClientTuning
): RedisOptions {
    const {commandTimeout: _drop, ...base} = buildRedisBaseOptions(settings);
    return {...base, maxRetriesPerRequest: null};
}

/** The same two blocking-connection rules as `buildBlockingRedisOptions`,
 *  shaped as a `duplicate()` override — turns a copy of an existing client
 *  into a blocking-read connection without rebuilding its base options. */
export function buildBlockingDuplicateOverride(): Partial<RedisOptions> {
    return {maxRetriesPerRequest: null, commandTimeout: undefined};
}

export class RedisClients {
    private readonly logger = getLogger('redis-clients');
    readonly cmd: Redis;
    readonly coordination: Redis;
    readonly durableWrite: Redis;
    readonly telemetryWrite: Redis;
    readonly sub: Redis;
    readonly statusBlocking: Redis;
    readonly snapshotBlocking: Redis;
    readonly deviceEventBlocking: Redis;
    readonly auditBlocking: Redis;
    readonly emSyncBlocking: Redis;
    readonly sensorCaptureBlocking: Redis;
    readonly ingressAuditBlocking: Redis;
    readonly #url: string;

    constructor(options: RedisClientsOptions) {
        this.#url = options.url;
        const baseOpts = buildRedisBaseOptions(tuning.redis);
        const blockOpts = buildBlockingRedisOptions(tuning.redis);
        this.cmd = new Redis(this.#url, {
            ...baseOpts,
            maxRetriesPerRequest: tuning.redis.cmdRetriesMax
        });
        this.coordination = this.#makeCommand(baseOpts, 'coordination');
        this.durableWrite = this.#makeCommand(baseOpts, 'durable-write');
        this.telemetryWrite = this.#makeCommand(baseOpts, 'telemetry-write');
        this.sub = new Redis(this.#url, {
            ...baseOpts,
            // Pub/Sub commands ignore retries; subscribe must not throw mid-reconnect.
            maxRetriesPerRequest: null
        });
        // One dedicated connection per always-on blocking drainer.
        this.statusBlocking = this.#makeBlocking(blockOpts, 'status');
        this.snapshotBlocking = this.#makeBlocking(blockOpts, 'snapshot');
        this.deviceEventBlocking = this.#makeBlocking(
            blockOpts,
            'device-event'
        );
        this.auditBlocking = this.#makeBlocking(blockOpts, 'audit');
        this.emSyncBlocking = this.#makeBlocking(blockOpts, 'em-sync');
        this.sensorCaptureBlocking = this.#makeBlocking(
            blockOpts,
            'sensor-capture'
        );
        this.ingressAuditBlocking = this.#makeBlocking(
            blockOpts,
            'ingress-audit'
        );
        this.cmd.on('error', (err) => this.logger.warn('cmd error', {err}));
        this.sub.on('error', (err) => this.logger.warn('sub error', {err}));
        this.cmd.on('reconnecting', () => this.logger.info('cmd reconnecting'));
        this.sub.on('reconnecting', () => this.logger.info('sub reconnecting'));
    }

    #makeCommand(opts: RedisOptions, label: string): Redis {
        const client = new Redis(this.#url, {
            ...opts,
            maxRetriesPerRequest: tuning.redis.cmdRetriesMax
        });
        client.on('error', (err) => this.logger.warn('%s error', label, {err}));
        client.on('reconnecting', () =>
            this.logger.info('%s reconnecting', label)
        );
        return client;
    }

    #makeBlocking(opts: RedisOptions, label: string): Redis {
        const client = new Redis(this.#url, opts);
        client.on('error', (err) =>
            this.logger.warn('%s-blocking error', label, {err})
        );
        client.on('reconnecting', () =>
            this.logger.info('%s-blocking reconnecting', label)
        );
        return client;
    }

    async disconnect(): Promise<void> {
        await Promise.allSettled([
            this.cmd.quit(),
            this.coordination.quit(),
            this.durableWrite.quit(),
            this.telemetryWrite.quit(),
            this.sub.quit(),
            this.statusBlocking.quit(),
            this.snapshotBlocking.quit(),
            this.deviceEventBlocking.quit(),
            this.auditBlocking.quit(),
            this.emSyncBlocking.quit(),
            this.sensorCaptureBlocking.quit(),
            this.ingressAuditBlocking.quit()
        ]);
    }
}

export function initSharedRedis(opts: RedisClientsOptions): RedisClients {
    const existing = peekRedisClients();
    if (existing) return existing;
    if (!opts.url) {
        throw new Error(
            'initSharedRedis: empty URL. Set FM_REDIS_URL or FM_REDIS_DISABLED=true.'
        );
    }
    const created = new RedisClients(opts);
    setRedisClients(created);
    return created;
}

export function getSharedRedis(): RedisClients {
    const clients = peekRedisClients();
    if (!clients) {
        throw new Error(
            'RedisClients not initialised — call initSharedRedis()'
        );
    }
    return clients;
}

export function resetSharedRedisForTests(): void {
    setRedisClients(undefined);
}

// Quit every client if initialised; keeps callers off getSharedRedis().
export async function shutdownSharedRedis(): Promise<void> {
    const clients = peekRedisClients();
    if (!clients) return;
    await clients.disconnect();
    setRedisClients(undefined);
}

// Test-only — inject fake clients without touching ioredis. A single `blocking`
// fake stands in for every per-drainer blocking client.
export function setSharedRedisForTests(
    cmd: unknown,
    sub: unknown,
    blocking: unknown = cmd,
    writeClients: {
        durable?: unknown;
        telemetry?: unknown;
        coordination?: unknown;
    } = {}
): void {
    setRedisClients({
        cmd,
        coordination: writeClients.coordination ?? cmd,
        durableWrite: writeClients.durable ?? cmd,
        telemetryWrite: writeClients.telemetry ?? cmd,
        sub,
        statusBlocking: blocking,
        snapshotBlocking: blocking,
        deviceEventBlocking: blocking,
        auditBlocking: blocking,
        emSyncBlocking: blocking,
        sensorCaptureBlocking: blocking,
        ingressAuditBlocking: blocking,
        disconnect: async () => {}
    } as unknown as RedisClients);
}
