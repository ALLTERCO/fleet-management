// The database announces every authz_version bump, so a write path that skips invalidation cannot leave cached rights stale.

import {Injectable} from '@nestjs/common';
import {Client} from 'pg';

import {tuning} from '../../../../../platform/config';
import {kv} from '../../../../../platform/redis/services/redisServices.service';
import {LoggerFactory} from '../../../../../platform/shared/services/logging/loggerFactory';
import {loadAuthzConfig} from './config';
import {
    invalidateAuthzTenantHere,
    invalidateAuthzTenantStrict
} from './runtime';

import type {CategoryLogger} from '../../../../../platform/shared/services/logging/logger';

export const AUTHZ_VERSION_CHANNEL = 'fm_authz_version';
export const AUTHZ_LISTENER_APPLICATION_NAME = 'fm-authz-version-listener';
const FIRST_RETRY_MS = 100;

/** A channel another module listens to on this connection, so a process holds one LISTEN session. */
export interface NotifyChannel {
    onMessage(payload: string): Promise<void>;
    /** After every connect: messages sent while no session listened are lost. */
    onConnect(): Promise<void>;
}

function claimKey(payload: string): string {
    return `${loadAuthzConfig().keyPrefix}:authz-notify:${payload}`;
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms).unref());
}

/** The process's one LISTEN session, as the app boot starts and stops it and adds channels to it. */
export interface AuthzNotifySession {
    start(connectionString: string): Promise<void>;
    stop(): Promise<void>;
    addNotifyChannel(name: string, channel: NotifyChannel): Promise<void>;
    handleAuthzVersionNotification(payload: string): Promise<void>;
}

/** Holds the one LISTEN session of this process and drops cached rights on every authz_version bump. */
@Injectable()
export class AuthzVersionListener implements AuthzNotifySession {
    private readonly logger: CategoryLogger;
    private readonly channels = new Map<string, NotifyChannel>();
    private client: Client | null = null;
    private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    private stopped = true;
    private generation = 0;
    // One retry loop per tenant; claims are the dedupe keys this process holds.
    private readonly pending = new Map<
        string,
        {claims: string[]; publish: boolean; again: boolean}
    >();

    public constructor(loggerFactory: LoggerFactory) {
        this.logger = loggerFactory.get('authz-version-listener');
    }

    // Every process gets each message; the first to claim it also tells peers.
    private async firstToClaim(key: string): Promise<boolean> {
        if (tuning.redis.disabled) return true;
        try {
            return await kv.setIfAbsent(
                key,
                '1',
                tuning.zitadel.authzNotifyDedupeTtlSeconds
            );
        } catch (err) {
            // An extra publish is safe; a missed one is not.
            this.logger.warn('authz notify dedupe failed, publishing', {err});
            return true;
        }
    }

    // A claim this process will never honour must not keep blocking peers.
    private async releaseClaims(claims: string[]): Promise<void> {
        if (tuning.redis.disabled || claims.length === 0) return;
        await Promise.all(claims.map((claim) => kv.delete(claim))).catch(
            (err) =>
                this.logger.warn('authz notify claim release failed', {err})
        );
    }

    // A dropped invalidation leaves rights stale forever, so retry until it lands.
    private async invalidateUntilDone(
        tenantId: string,
        claim: string | null
    ): Promise<void> {
        const running = this.pending.get(tenantId);
        if (running) {
            running.again = true;
            if (claim) {
                running.claims.push(claim);
                running.publish = true;
            }
            return;
        }
        const entry = {
            claims: claim ? [claim] : [],
            publish: !!claim,
            again: true
        };
        this.pending.set(tenantId, entry);
        let delay = FIRST_RETRY_MS;
        while (entry.again) {
            entry.again = false;
            try {
                // The claimer publishes; everyone else drops only its own state.
                await (entry.publish
                    ? invalidateAuthzTenantStrict(tenantId)
                    : invalidateAuthzTenantHere(tenantId));
            } catch (err) {
                entry.again = true;
                if (this.stopped) break;
                this.logger.warn(
                    'authz invalidation failed tenant=%s, retry in %dms',
                    tenantId,
                    delay,
                    {err}
                );
                await sleep(delay);
                delay = Math.min(
                    delay * 2,
                    tuning.zitadel.authzNotifyReconnectMs
                );
            }
        }
        this.pending.delete(tenantId);
        if (entry.again) await this.releaseClaims(entry.claims);
    }

    public async handleAuthzVersionNotification(
        payload: string
    ): Promise<void> {
        const tenantId = payload.slice(0, payload.lastIndexOf(':'));
        if (!tenantId) return;
        const key = claimKey(payload);
        // A peer that claimed the message and died must not leave this process stale.
        await this.invalidateUntilDone(
            tenantId,
            (await this.firstToClaim(key)) ? key : null
        );
    }

    // Messages sent while no process listened are lost, so every connect drops every tenant.
    private async invalidateEveryTenant(listener: Client): Promise<void> {
        const {rows} = await listener.query<{id: string}>(
            'SELECT id FROM organization.profile'
        );
        // Each process missed its own messages; telling peers would only repeat their work.
        for (const {id} of rows) await invalidateAuthzTenantHere(id);
        this.logger.warn(
            'authz version listener connected; invalidated %d tenants',
            rows.length
        );
    }

    private scheduleReconnect(connectionString: string): void {
        if (this.stopped || this.reconnectTimer) return;
        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            void this.connect(connectionString);
        }, tuning.zitadel.authzNotifyReconnectMs);
    }

    private async connect(connectionString: string): Promise<void> {
        const gen = this.generation;
        const cancelled = () => this.stopped || gen !== this.generation;
        const listener = new Client({
            connectionString,
            connectionTimeoutMillis: tuning.db.connectionTimeoutMs,
            // Names the connection in pg_stat_activity for operators and tests.
            application_name: AUTHZ_LISTENER_APPLICATION_NAME
        });
        listener.on('notification', (message) => {
            const other = this.channels.get(message.channel);
            if (other) {
                void other.onMessage(message.payload ?? '').catch((err) =>
                    this.logger.error(
                        '%s notification failed',
                        message.channel,
                        {
                            err
                        }
                    )
                );
                return;
            }
            if (message.channel !== AUTHZ_VERSION_CHANNEL || !message.payload) {
                return;
            }
            void this.handleAuthzVersionNotification(message.payload).catch(
                (err) =>
                    this.logger.error('authz version notification failed', {
                        err
                    })
            );
        });
        const lost = (err?: Error) => {
            if (this.client !== listener) return;
            this.client = null;
            this.logger.error(
                'authz version listener lost: %s',
                err ?? 'closed'
            );
            this.scheduleReconnect(connectionString);
        };
        listener.on('error', lost);
        listener.on('end', () => lost());
        try {
            await listener.connect();
            if (cancelled()) throw new Error('listener stopped');
            await listener.query(`LISTEN ${AUTHZ_VERSION_CHANNEL}`);
            if (cancelled()) throw new Error('listener stopped');
            this.client = listener;
            // Taken with client set: a channel added later listens on its own, so none is visited twice.
            for (const [name, channel] of [...this.channels]) {
                await listener.query(`LISTEN ${name}`);
                await channel.onConnect();
            }
            // A failed full drop must reconnect and try again, not go unnoticed.
            await this.invalidateEveryTenant(listener);
        } catch (err) {
            if (this.client === listener) this.client = null;
            await listener.end().catch(() => {});
            if (cancelled()) return;
            this.logger.error('authz version listener connect failed', {err});
            this.scheduleReconnect(connectionString);
        }
    }

    /** Never rejects: a failed LISTEN is logged, and the next connect listens again. */
    public async addNotifyChannel(
        name: string,
        channel: NotifyChannel
    ): Promise<void> {
        this.channels.set(name, channel);
        const listener = this.client;
        if (!listener) return;
        try {
            await listener.query(`LISTEN ${name}`);
            await channel.onConnect();
        } catch (err) {
            this.logger.error('LISTEN %s failed', name, {err});
        }
    }

    public async start(connectionString: string): Promise<void> {
        if (!this.stopped) return;
        this.stopped = false;
        this.generation++;
        await this.connect(connectionString);
    }

    public async stop(): Promise<void> {
        this.stopped = true;
        this.generation++;
        if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
        const owed = [...this.pending.values()].flatMap((entry) =>
            entry.claims.splice(0)
        );
        await this.releaseClaims(owed);
        const listener = this.client;
        this.client = null;
        await listener?.end();
    }
}
