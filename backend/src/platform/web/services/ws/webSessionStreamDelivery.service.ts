// What a session stream sender hands to its socket: one batch of entries at a time, acked after the send,
// and the stream-id helpers the replay steps share.

import {Injectable} from '@nestjs/common';

import {tuning} from '../../../config';
import * as Observability from '../../../observability/Observability';
import {type StreamEntry} from '../../../redis/RedisStream';
import {getLogger} from '../../../shared/services/logging/logger';
import {ClientConnections} from './webClientConnections.service';
import {ClientSubscriptionRegistry} from './webClientSubscriptionRegistry.service';
import {
    isSocketNotOpenError,
    strictSocketSend
} from './webSafeSocketSend.service';
import {shouldDeliver} from './webSubscriberFilter.service';

import type {WebSocket} from 'ws';
import type {SessionEventStream} from './webSessionEventStream.service';
import type {SubscriberFilter} from './webSubscriberFilter.service';

// Push a resync signal to a live client after its stream vanished mid-session.
// Reuses the reconnect resume contract (reason 'stream_expired') so the client
// refetches full state instead of silently missing the gap.
export function pushResyncRequired(socket: WebSocket): void {
    Observability.incrementLabeledCounter('event_resync_required', {
        reason: 'stream_expired'
    });
    try {
        strictSocketSend(
            socket,
            JSON.stringify({
                jsonrpc: '2.0',
                method: 'Session.ResyncRequired',
                params: {reason: 'stream_expired'}
            })
        );
    } catch (err) {
        // Socket closing mid-heal — the reconnect path will resync anyway.
        if (!isSocketNotOpenError(err)) throw err;
    }
}

// One sender's identity and its mutable run state, shared by the steps of its loop.
export interface SenderRun {
    socket: WebSocket;
    stream: SessionEventStream;
    lastSeenStreamId?: string;
    inner: SessionEventStream['stream'];
    group: string;
    consumer: string;
    stopped: boolean;
    lastTtlTouchMs: number;
    ttlRefreshMs: number;
}

// What the PEL replay learned: where to resume and which entries were lost.
export interface PelReplay {
    resumeFrom: string | undefined;
    gapIds: string[];
    resyncNeeded: boolean;
}

export type PendingPage = Awaited<
    ReturnType<SessionEventStream['stream']['readPending']>
>;

// What a batch has delivered so far; filled in even when a later send throws.
interface BatchProgress {
    lastSentId: string | undefined;
    ackIds: string[];
}

/** What SessionStreamDelivery offers the sender built on it. */
export interface SessionStreamDeliveryContract
    extends Pick<SessionStreamDelivery, never> {}

@Injectable()
export class SessionStreamDelivery implements SessionStreamDeliveryContract {
    protected readonly logger = getLogger('session-stream-sender');

    constructor(
        protected readonly subscriptions: ClientSubscriptionRegistry,
        protected readonly connections: ClientConnections
    ) {}

    protected async sendBatchAndAck(
        socket: WebSocket,
        inner: SessionEventStream['stream'],
        group: string,
        entries: StreamEntry[],
        opts: {minExclusiveStreamId?: string} = {}
    ): Promise<string | undefined> {
        const sent: BatchProgress = {lastSentId: undefined, ackIds: []};
        let sendFailed = false;
        let sendError: unknown;
        try {
            this.deliverEntries(
                socket,
                this.subscriptions.getClientSubscription(socket),
                entries,
                opts,
                sent
            );
        } catch (err) {
            sendFailed = true;
            sendError = err;
        }
        // One XACK per batch, also after a failed send so sent entries stay acked.
        try {
            await inner.ack(group, sent.ackIds);
        } catch (ackErr) {
            // ack() already logs and counts; the send error must pick the caller's path.
            if (!sendFailed) throw ackErr;
        }
        if (sendFailed) throw sendError;
        return sent.lastSentId;
    }

    private deliverEntries(
        socket: WebSocket,
        filter: SubscriberFilter | undefined,
        entries: StreamEntry[],
        opts: {minExclusiveStreamId?: string},
        sent: BatchProgress
    ): void {
        const connection = this.connections.forSocket(socket);
        for (const entry of entries) {
            // Unacked entries stay in the PEL; the session is over.
            if (connection && !connection.deliveryAllowed()) {
                connection.endForReauth('Session ended');
                break;
            }
            if (
                opts.minExclusiveStreamId &&
                !streamIdGreaterThan(entry.id, opts.minExclusiveStreamId)
            ) {
                sent.ackIds.push(entry.id);
                continue;
            }
            deliverOne(socket, filter, entry, sent);
        }
    }

    protected async replayRangeAfter(
        socket: WebSocket,
        inner: SessionEventStream['stream'],
        group: string,
        startId: string
    ): Promise<string> {
        let cursor = startId;
        while (socket.readyState === 1 /* OPEN */) {
            const entries = await inner.rangeAfter(
                cursor,
                tuning.ws.streamBatchSize
            );
            if (entries.length === 0) break;
            const lastSentId = await this.sendBatchAndAck(
                socket,
                inner,
                group,
                entries
            );
            cursor = lastSentId ?? cursor;
            if (entries.length < tuning.ws.streamBatchSize) break;
        }
        await inner.setGroupId(group, cursor);
        return cursor;
    }

    protected async sendPendingPage(
        run: SenderRun,
        replay: PelReplay,
        page: PendingPage
    ): Promise<void> {
        if (page.entries.length > 0) {
            Observability.incrementCounter('event_pel_replayed');
            const lastPendingId = await this.sendBatchAndAck(
                run.socket,
                run.inner,
                run.group,
                page.entries,
                {
                    minExclusiveStreamId: run.lastSeenStreamId
                }
            );
            replay.resumeFrom = maxStreamId(replay.resumeFrom, lastPendingId);
        }
        for (const id of page.gapIds) {
            if (
                !run.lastSeenStreamId ||
                streamIdGreaterThan(id, run.lastSeenStreamId)
            ) {
                replay.resyncNeeded = true;
            }
        }
        replay.gapIds.push(...page.gapIds);
    }

    protected logReplayFailure(label: string, err: unknown): void {
        if (isSocketNotOpenError(err)) {
            this.logger.debug('%s stopped: socket closed', label);
            return;
        }
        this.logger.warn('%s failed', label, {err});
    }
}

// One entry past the replay floor: dropped by the filter or sent, then acked either way.
function deliverOne(
    socket: WebSocket,
    filter: SubscriberFilter | undefined,
    entry: StreamEntry,
    sent: BatchProgress
): void {
    const kind = entry.fields.kind ?? 'unknown';
    const payload = entry.fields.payload ?? '';
    const parsed = parsePayloadObject(payload);
    if (
        filter &&
        !shouldDeliver(filter, {
            eventType: kind,
            deviceId: extractDeviceId(parsed)
        })
    ) {
        sent.ackIds.push(entry.id);
        Observability.incrementLabeledCounter('event_filtered_total', {
            kind
        });
        return;
    }
    strictSocketSend(socket, withStreamId(payload, parsed, entry.id));
    sent.ackIds.push(entry.id);
    sent.lastSentId = maxStreamId(sent.lastSentId, entry.id);
    Observability.incrementLabeledCounter('event_xack_total', {kind});
    // Bytes actually delivered to the client, per event kind: the "how
    // much data" measure for the widget data contract's effect on payload.
    Observability.incrementLabeledCounter(
        'event_delivered_bytes',
        {kind},
        payload.length
    );
}

function parsePayloadObject(payload: string): Record<string, unknown> | null {
    try {
        const parsed = JSON.parse(payload);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return null;
        }
        return parsed as Record<string, unknown>;
    } catch {
        return null;
    }
}

function withStreamId(
    payload: string,
    parsed: Record<string, unknown> | null,
    streamId: string
): string {
    if (parsed === null) return payload;
    return JSON.stringify({...parsed, streamId});
}

// Canonical source: payload.params.deviceId (Shelly RPC envelope).
function extractDeviceId(
    parsed: Record<string, unknown> | null
): string | undefined {
    if (parsed === null) return undefined;
    const params = parsed.params;
    if (params && typeof params === 'object' && !Array.isArray(params)) {
        const deviceId = (params as Record<string, unknown>).deviceId;
        if (typeof deviceId === 'string') return deviceId;
    }
    return undefined;
}

export function streamIdGreaterThan(left: string, right: string): boolean {
    const [leftMs, leftSeq] = splitStreamId(left);
    const [rightMs, rightSeq] = splitStreamId(right);
    if (leftMs !== rightMs) return leftMs > rightMs;
    return leftSeq > rightSeq;
}

export function maxStreamId(
    left: string | undefined,
    right: string | undefined
): string | undefined {
    if (!left) return right;
    if (!right) return left;
    return streamIdGreaterThan(left, right) ? left : right;
}

function splitStreamId(streamId: string): [number, number] {
    const [ms, seq] = streamId.split('-').map(Number);
    return [Number.isFinite(ms) ? ms : 0, Number.isFinite(seq) ? seq : 0];
}
