// Redis-less degraded mode. Writes events directly to the socket with no
// per-session stream durability. Used at boot when shared Redis isn't
// initialized (Tiny profile) or when getSharedRedis() throws.

import {Injectable} from '@nestjs/common';
import {WebSocket} from 'ws';

import {tuning} from '../../../config';
import {ObservabilityRecorder} from '../../../observability/services/observabilityRecorder.service';
import {getLogger} from '../../../shared/services/logging/logger';
import {ClientConnections} from './webClientConnections.service';
import {safeSocketSend} from './webSafeSocketSend.service';

export interface SessionSink {
    /** Same shape as SessionEventStream.append — caller doesn't care which mode. */
    append(kind: string, payload: string): Promise<void>;
    /** No-op for the Redis-less path. */
    drop(): Promise<void>;
    readonly mode: 'redis' | 'inmemory';
}

/** What InMemorySessionSink offers its takers. */
export interface InMemorySessionSinkContract
    extends Pick<InMemorySessionSink, 'mode' | 'append' | 'drop'> {}

@Injectable()
export class InMemorySessionSink
    implements SessionSink, InMemorySessionSinkContract
{
    private readonly logger = getLogger('session-inmem-sink');
    readonly mode = 'inmemory' as const;
    private readonly socket: WebSocket;
    private readonly connections: ClientConnections;
    private readonly clientId: string;
    private destroyed = false;

    constructor(
        socket: WebSocket,
        clientId: string,
        connections: ClientConnections,
        private readonly recorder: ObservabilityRecorder
    ) {
        this.connections = connections;
        this.socket = socket;
        this.clientId = clientId;
    }

    async append(kind: string, payload: string): Promise<void> {
        if (this.destroyed) return;
        const connection = this.connections.forSocket(this.socket);
        if (connection && !connection.deliveryAllowed()) {
            connection.endForReauth('Session ended');
            return;
        }
        // Drop on slow consumer — mirrors SessionStreamSender backpressure.
        if (this.socket.bufferedAmount > tuning.ws.senderPauseBytes) {
            this.recorder.incrementLabeledCounter(
                'event_inmem_send_dropped_slow',
                {kind}
            );
            this.recorder.recordBackpressure({
                clientId: this.clientId,
                bufferedBytes: this.socket.bufferedAmount,
                action: 'dropped'
            });
            this.logger.warn(
                'inmem send dropped kind=%s reason=slow-consumer buffered=%d',
                kind,
                this.socket.bufferedAmount
            );
            return;
        }
        const result = safeSocketSend(this.socket, payload);
        if (result.sent) {
            this.recorder.incrementLabeledCounter('event_inmem_send_total', {
                kind
            });
        } else {
            this.logger.warn(
                'inmem send dropped kind=%s reason=%s',
                kind,
                result.reason
            );
        }
    }

    async drop(): Promise<void> {
        this.destroyed = true;
    }
}
