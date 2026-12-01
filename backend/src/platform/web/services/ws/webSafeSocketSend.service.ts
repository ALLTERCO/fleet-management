// Single guard for the WS-send-after-close race. Every WS write path routes
// through here so the readyState check + drop counter live in one place.

import {Injectable} from '@nestjs/common';

import * as Observability from '../../../observability/Observability';
import {ObservabilityRecorder} from '../../../observability/services/observabilityRecorder.service';
import {getLogger} from '../../../shared/services/logging/logger';
import {SocketNotOpenError} from '../../types/webSocketNotOpenError.types';
import {readySocketSender} from '../ports/socketSend.slot';

import type {WebSocket} from 'ws';
import type {Sendable} from '../../../rpc/types';

const WS_OPEN = 1;

export function isSocketNotOpenError(error: unknown): boolean {
    return error instanceof SocketNotOpenError;
}

// Test fakes (Sendable) have no readyState — treat as always-open.
function isOpen(socket: Sendable | WebSocket): boolean {
    return !('readyState' in socket) || socket.readyState === WS_OPEN;
}

export interface SafeSendResult {
    sent: boolean;
    reason?: 'not-open' | 'throw';
}

/** What callers may ask of the socket sender; SocketSender implements it. */
export interface SocketSenderPort {
    safeSocketSend(
        socket: Sendable | WebSocket,
        payload: string
    ): SafeSendResult;
}

@Injectable()
export class SocketSender implements SocketSenderPort {
    private readonly logger = getLogger('safe-socket-send');

    // Send a payload, counting and logging drops instead of throwing.
    constructor(
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    safeSocketSend(
        socket: Sendable | WebSocket,
        payload: string
    ): SafeSendResult {
        if (!isOpen(socket)) {
            this.observabilityRecorder.incrementCounter(
                'ws_send_dropped_closed'
            );
            return {sent: false, reason: 'not-open'};
        }
        try {
            socket.send(payload);
            return {sent: true};
        } catch (err) {
            this.observabilityRecorder.incrementCounter(
                'ws_send_dropped_closed'
            );
            this.logger.debug('socket.send dropped', {err});
            return {sent: false, reason: 'throw'};
        }
    }
}

// Thin call through the slot: plain function files keep this import until they take the class by injection.
export function safeSocketSend(
    socket: Sendable | WebSocket,
    payload: string
): SafeSendResult {
    return readySocketSender().safeSocketSend(socket, payload);
}

// Strict variant — throws on closed socket so callers can abort batches and
// leave un-sent entries in PEL for the next session.
export function strictSocketSend(socket: WebSocket, payload: string): void {
    if (socket.readyState !== WS_OPEN) {
        Observability.incrementCounter('ws_send_dropped_closed');
        throw new SocketNotOpenError();
    }
    socket.send(payload);
}

// Bounded poll for WS to reach OPEN. Polling (not listeners) keeps
// ConnectionContext the sole owner of the socket close lifecycle.
export async function waitForSocketOpen(
    socket: WebSocket,
    timeoutMs: number,
    pollIntervalMs: number
): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const state = socket.readyState;
        if (state === WS_OPEN) return true;
        if (state !== 0 /* CONNECTING */) return false;
        await new Promise<void>((r) => setTimeout(r, pollIntervalMs));
    }
    return socket.readyState === WS_OPEN;
}
