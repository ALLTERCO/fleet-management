// The ways a session binding lets go of what it holds: the socket, the blocking reader client and the sender.

import {Injectable} from '@nestjs/common';

import {buildBlockingDuplicateOverride} from '../../../redis/RedisClients';
import {getLogger} from '../../../shared/services/logging/logger';

import type {Redis, RedisOptions} from 'ioredis';
import type WebSocket from 'ws';
import type {SessionBinding} from '../../types/webSessionStreamRegistry.types';

/** What SessionBindingClose offers the registry built on it. */
export interface SessionBindingCloseContract
    extends Pick<SessionBindingClose, never> {}

@Injectable()
export class SessionBindingClose implements SessionBindingCloseContract {
    protected readonly logger = getLogger('session-stream-registry');

    protected terminateSocket(socket: WebSocket): void {
        try {
            socket.terminate();
        } catch (error) {
            this.logger.debug(
                'superseded socket terminate failed: %s',
                error instanceof Error ? error.message : String(error)
            );
        }
    }

    // Duplicate the shared client into this session's dedicated blocking reader.
    // Never attaches listeners to the source client — per-session listeners on
    // the shared cmd client would accumulate across sessions.
    protected duplicateBlockingReader(client: Redis): Redis {
        const duplicate = (
            client as {duplicate?: (override?: Partial<RedisOptions>) => Redis}
        ).duplicate;
        if (typeof duplicate !== 'function') return client;
        const duplicateClient = duplicate.call(
            client,
            buildBlockingDuplicateOverride()
        );
        duplicateClient.on('error', (err) =>
            this.logger.warn('session reader redis error', {err})
        );
        return duplicateClient;
    }

    protected async waitForSessionSenderDone(
        binding: SessionBinding
    ): Promise<void> {
        try {
            await binding.sender?.done;
        } catch (error) {
            this.logger.debug(
                'session sender stopped with error: %s',
                error instanceof Error ? error.message : String(error)
            );
        }
    }

    protected async closeRedisClient(
        client: Redis | undefined,
        label: 'writer' | 'reader'
    ): Promise<void> {
        if (!client) return;
        try {
            await client.quit();
        } catch (error) {
            this.logger.debug(
                'session %s redis close failed: %s',
                label,
                error instanceof Error ? error.message : String(error)
            );
        }
    }
}
