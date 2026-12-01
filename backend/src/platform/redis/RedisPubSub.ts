// Typed wrapper over ioredis PUBLISH/SUBSCRIBE/PSUBSCRIBE.

import * as Observability from '../observability/Observability';
import {getLogger} from '../shared/services/logging/logger';
import {getSharedRedis} from './RedisClients';
import {
    peekRedisPubSub,
    setRedisPubSub
} from './services/ports/redisPubSub.slot';
import {countRedisCommandError} from './services/redisCommandBackpressure.service';

import type {Redis} from 'ioredis';

// Maps "fm:org:org-123" → "org" so counters have bounded cardinality.
function channelCategory(channel: string): string {
    const parts = channel.split(':');
    return parts[1] ?? channel;
}

export type MessageHandler = (channel: string, payload: string) => void;
export type PatternHandler = (
    pattern: string,
    channel: string,
    payload: string
) => void;

export class RedisPubSub {
    private readonly logger = getLogger('redis-pubsub');
    readonly #cmd: Redis;
    readonly #sub: Redis;
    readonly #channelHandlers = new Map<string, Set<MessageHandler>>();
    readonly #patternHandlers = new Map<string, Set<PatternHandler>>();
    #wired = false;
    #messageDispatcher: ((channel: string, message: string) => void) | null =
        null;
    #patternDispatcher:
        | ((pattern: string, channel: string, message: string) => void)
        | null = null;

    constructor(cmd: Redis, sub: Redis) {
        this.#cmd = cmd;
        this.#sub = sub;
    }

    /**
     * Detach the message/pmessage listeners so the sub client can be
     * cleanly closed at shutdown without leaving callbacks pinned.
     */
    unwire(): void {
        if (!this.#wired) return;
        if (this.#messageDispatcher) {
            this.#sub.off('message', this.#messageDispatcher);
            this.#messageDispatcher = null;
        }
        if (this.#patternDispatcher) {
            this.#sub.off('pmessage', this.#patternDispatcher);
            this.#patternDispatcher = null;
        }
        this.#wired = false;
    }

    async publish(channel: string, payload: string): Promise<void> {
        try {
            await this.#cmd.publish(channel, payload);
            // Bound cardinality: label by category (segment 2), not the raw
            // channel (which may include an orgId tail and grow unbounded).
            Observability.incrementLabeledCounter('pubsub_published_total', {
                category: channelCategory(channel)
            });
        } catch (err) {
            countRedisCommandError('publish', err);
            this.logger.warn('publish failed channel=%s', channel, {err});
            throw err;
        }
    }

    async subscribe(channel: string, handler: MessageHandler): Promise<void> {
        this.#wireDispatchOnce();
        const handlers = this.#channelHandlers.get(channel) ?? new Set();
        handlers.add(handler);
        this.#channelHandlers.set(channel, handlers);
        if (handlers.size === 1) {
            try {
                await this.#sub.subscribe(channel);
            } catch (err) {
                // Not listening: forget the handler so a retry subscribes again.
                forgetHandler(this.#channelHandlers, channel, handler);
                Observability.incrementCounter('redis_sub_errors_total');
                this.logger.warn('subscribe failed channel=%s', channel, {err});
                throw err;
            }
        }
    }

    async psubscribe(pattern: string, handler: PatternHandler): Promise<void> {
        this.#wireDispatchOnce();
        const handlers = this.#patternHandlers.get(pattern) ?? new Set();
        handlers.add(handler);
        this.#patternHandlers.set(pattern, handlers);
        if (handlers.size === 1) {
            try {
                await this.#sub.psubscribe(pattern);
            } catch (err) {
                // Not listening: forget the handler so a retry subscribes again.
                forgetHandler(this.#patternHandlers, pattern, handler);
                Observability.incrementCounter('redis_sub_errors_total');
                this.logger.warn('psubscribe failed pattern=%s', pattern, {
                    err
                });
                throw err;
            }
        }
    }

    async unsubscribe(channel: string, handler: MessageHandler): Promise<void> {
        const handlers = this.#channelHandlers.get(channel);
        if (!handlers) return;
        handlers.delete(handler);
        if (handlers.size === 0) {
            this.#channelHandlers.delete(channel);
            try {
                await this.#sub.unsubscribe(channel);
            } catch (err) {
                this.logger.warn('unsubscribe failed channel=%s', channel, {
                    err
                });
            }
        }
    }

    #wireDispatchOnce(): void {
        if (this.#wired) return;
        this.#wired = true;
        this.#messageDispatcher = (channel: string, message: string) => {
            Observability.incrementLabeledCounter('pubsub_received_total', {
                category: channelCategory(channel)
            });
            const handlers = this.#channelHandlers.get(channel);
            if (!handlers) return;
            for (const handler of handlers) {
                try {
                    handler(channel, message);
                } catch (err) {
                    Observability.incrementLabeledCounter(
                        'pubsub_handler_errors_total',
                        {category: channelCategory(channel)}
                    );
                    this.logger.warn('handler threw channel=%s', channel, {
                        err
                    });
                }
            }
        };
        this.#patternDispatcher = (
            pattern: string,
            channel: string,
            message: string
        ) => {
            Observability.incrementLabeledCounter('pubsub_received_total', {
                category: channelCategory(channel)
            });
            const handlers = this.#patternHandlers.get(pattern);
            if (!handlers) return;
            for (const handler of handlers) {
                try {
                    handler(pattern, channel, message);
                } catch (err) {
                    Observability.incrementLabeledCounter(
                        'pubsub_handler_errors_total',
                        {category: channelCategory(channel)}
                    );
                    this.logger.warn(
                        'pattern handler threw pattern=%s',
                        pattern,
                        {
                            err
                        }
                    );
                }
            }
        };
        this.#sub.on('message', this.#messageDispatcher);
        this.#sub.on('pmessage', this.#patternDispatcher);
    }
}

// Process singleton — one dispatcher on the shared sub client.
export function getSharedPubSub(): RedisPubSub {
    const existing = peekRedisPubSub();
    if (existing) return existing;
    const {cmd, sub} = getSharedRedis();
    const created = new RedisPubSub(cmd, sub);
    setRedisPubSub(created);
    return created;
}

export function resetSharedPubSubForTests(): void {
    setRedisPubSub(undefined);
}

function forgetHandler<H>(
    handlersByKey: Map<string, Set<H>>,
    key: string,
    handler: H
): void {
    const handlers = handlersByKey.get(key);
    if (!handlers) return;
    handlers.delete(handler);
    if (handlers.size === 0) handlersByKey.delete(key);
}
