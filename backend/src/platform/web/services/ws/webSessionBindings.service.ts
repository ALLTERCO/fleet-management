// What the session stream registry keeps per socket and how a binding is registered, closed and parked.

import {randomUUID} from 'node:crypto';

import {Injectable} from '@nestjs/common';

import * as Observability from '../../../observability/Observability';
import {ObservabilityRecorder} from '../../../observability/services/observabilityRecorder.service';
import {ClientSubscriptionRegistry} from './webClientSubscriptionRegistry.service';
import {KeyedSerialQueue} from './webKeyedSerialQueue.service';
import {PendingSubscriptionRestore} from './webPendingSubscriptionRestore.service';
import {SessionBindingClose} from './webSessionBindingClose.service';
import {
    type ParkedSession,
    type SessionOwner,
    SessionResumeRegistry,
    sameOwner,
    sessionKey
} from './webSessionResumeRegistry.service';
import {probeSocketAlive} from './webSocketLivenessProbe.service';

import type WebSocket from 'ws';
import type {
    BindingSnapshotRecord,
    PredecessorClaim,
    RedisAttachInput,
    ResumePlan,
    ResyncReason,
    SessionBinding,
    SessionStreamRequest,
    SessionStreamResult
} from '../../types/webSessionStreamRegistry.types';
import type {ConnectionContext} from './webConnectionContext.service';
import type {SessionSink} from './webInMemorySessionSink.service';
import type {SessionCapture} from './webSessionCapture.service';
import type {SessionEventStream} from './webSessionEventStream.service';

export const WS_OPEN = 1;

export function resultOf(
    binding: SessionBinding,
    resyncRequired?: ResyncReason
): SessionStreamResult {
    return {
        sink: binding.sink,
        capture: binding.capture,
        connectionId: binding.connectionId,
        mode: binding.sink.mode,
        ...(resyncRequired ? {resyncRequired} : {})
    };
}

export function freshPlan(resyncRequired?: ResyncReason): ResumePlan {
    return {connectionId: randomUUID(), resyncRequired};
}

// A broken gap must never replay partially: drop it and make the client resync.
export async function adoptOrDiscard(
    session: ParkedSession
): Promise<PredecessorClaim> {
    if (!session.capture.gapBroken()) return {capture: session.capture};
    Observability.incrementCounter('ws_resume_gap_broken');
    await session.discard();
    return {refusal: 'stream_trimmed'};
}

export function recordResync(reason: ResyncReason | undefined): void {
    if (!reason) return;
    Observability.incrementLabeledCounter('event_resync_required', {reason});
}

export function captureSink(
    capture: SessionCapture,
    stream: SessionEventStream
): SessionSink {
    const append = async (kind: string, payload: string): Promise<void> => {
        capture.countAppend();
        if (!capture.accepts()) return;
        const written = await stream.append(kind, payload);
        if (!written) capture.markWriteFailed();
    };
    return {mode: 'redis', append, drop: () => stream.drop()};
}

export async function discardStream(
    capture: SessionCapture,
    stream: SessionEventStream
): Promise<void> {
    capture.release();
    await stream.drop();
}

// Attach the active connectionId AND consume a pending filter if the
// client supplied a previous one. Filter restore is independent of stream
// persistence, so inmemory mode can still restore even when the stream
// itself is brand-new.
export function bindFilterRestore(
    subscriptions: ClientSubscriptionRegistry,
    pendingRestore: PendingSubscriptionRestore,
    socket: WebSocket,
    userId: string,
    activeConnectionId: string,
    requestedConnectionId?: string
): void {
    subscriptions.attachConnectionId(socket, activeConnectionId);
    const lookupId = requestedConnectionId ?? activeConnectionId;
    const pending = pendingRestore.consumePendingFilter(userId, lookupId);
    if (pending) {
        subscriptions.setClientSubscription(
            socket,
            pending,
            activeConnectionId
        );
    }
}

// No stream to replay from: any resume attempt must resync.
export function inMemoryResyncReason(
    req: SessionStreamRequest
): ResyncReason | undefined {
    if (req.connectionId) return 'stream_expired';
    if (req.lastSeenStreamId) return 'no_offset';
    return undefined;
}

/** What SessionBindings offers the registry built on it. */
export interface SessionBindingsContract
    extends Pick<SessionBindings, 'snapshotBindings'> {}

@Injectable()
export class SessionBindings
    extends SessionBindingClose
    implements SessionBindingsContract
{
    // Enumerable on purpose — snapshotBindings() walks live bindings on
    // shutdown. Entries are cleared in onClose, so no GC risk.
    protected readonly bindings = new Map<WebSocket, SessionBinding>();

    // Redis-mode bindings by session key, so a resume can find a live owner.
    protected readonly liveSessions = new Map<string, SessionBinding>();

    constructor(
        protected readonly subscriptions: ClientSubscriptionRegistry,
        protected readonly pendingRestore: PendingSubscriptionRestore,
        protected readonly queue: KeyedSerialQueue,
        protected readonly resumeRegistry: SessionResumeRegistry,
        protected readonly recorder: ObservabilityRecorder
    ) {
        super();
    }

    // One resume, close or expiry at a time per session key.
    protected withResumeLock<T>(
        input: RedisAttachInput,
        work: () => Promise<T>
    ): Promise<T> {
        const {req, owner} = input;
        if (!req.connectionId) return work();
        return this.queue.runExclusive(
            sessionKey(owner, req.connectionId),
            work
        );
    }

    protected async claimParkedSession(
        key: string,
        owner: SessionOwner
    ): Promise<PredecessorClaim> {
        const parked = this.resumeRegistry.findParkedSession(key);
        if (!parked) return {};
        if (!sameOwner(parked.owner, owner)) return {refusal: 'stream_expired'};
        this.resumeRegistry.unparkSession(key);
        return adoptOrDiscard(parked);
    }

    snapshotBindings(): BindingSnapshotRecord[] {
        const out: BindingSnapshotRecord[] = [];
        for (const [socket, binding] of this.bindings) {
            out.push({socket, connectionId: binding.connectionId});
        }
        return out;
    }

    protected async supersedeBinding(binding: SessionBinding): Promise<void> {
        binding.superseded = true;
        this.liveSessions.delete(
            sessionKey(binding.owner, binding.connectionId)
        );
        // Old reader must stop before the new one reads the same group.
        binding.sender?.stop();
        await this.waitForSessionSenderDone(binding);
        this.terminateSocket(binding.socket);
        this.recorder.incrementCounter('ws_resume_takeover');
    }

    protected registerRedisBinding(
        input: RedisAttachInput,
        plan: ResumePlan,
        binding: SessionBinding
    ): void {
        const {ctx, req, owner} = input;
        this.bindings.set(ctx.socket, binding);
        this.liveSessions.set(sessionKey(owner, plan.connectionId), binding);
        ctx.holdAfterClose(binding.capture.released);
        bindFilterRestore(
            this.subscriptions,
            this.pendingRestore,
            ctx.socket,
            owner.userId,
            plan.connectionId,
            req.connectionId
        );
        ctx.onClose(() => this.closeRedisBinding(ctx, binding));
    }

    private closeRedisBinding(
        ctx: ConnectionContext,
        binding: SessionBinding
    ): Promise<void> {
        this.bindings.delete(ctx.socket);
        this.subscriptions.forgetConnectionId(ctx.socket);
        const key = sessionKey(binding.owner, binding.connectionId);
        return this.queue.runExclusive(key, () =>
            this.retireRedisBinding(ctx, binding)
        );
    }

    // Socket gone: stop reading, then keep capturing for the grace window so a
    // resume replays the gap. Revoked or grace-off sessions are discarded.
    private async retireRedisBinding(
        ctx: ConnectionContext,
        binding: SessionBinding
    ): Promise<void> {
        const key = sessionKey(binding.owner, binding.connectionId);
        if (this.liveSessions.get(key) === binding)
            this.liveSessions.delete(key);
        binding.sender?.stop();
        await this.waitForSessionSenderDone(binding);
        await this.closeRedisClient(binding.readerClient, 'reader');
        if (binding.superseded) return;
        binding.capture.releasePredecessor();
        const {graceMs} = this.resumeRegistry.resumePolicy();
        if (!ctx.isResumable || graceMs === 0) {
            await binding.discard();
            return;
        }
        // A late XADD can recreate an expired key with no TTL — re-arm first.
        await binding.stream?.touch();
        binding.capture.park();
        this.resumeRegistry.parkSession(key, binding);
    }

    // The key carries the userId, so only the same user ever reaches a session;
    // sameOwner() also pins the organization.
    protected claimPredecessor(
        input: RedisAttachInput,
        connectionId: string
    ): Promise<PredecessorClaim> {
        const key = sessionKey(input.owner, connectionId);
        const live = this.liveSessions.get(key);
        if (live && live.socket !== input.ctx.socket) {
            return this.claimLiveSession(live, input.owner);
        }
        return this.claimParkedSession(key, input.owner);
    }

    // Another socket still holds the session: a live peer (second tab) keeps it,
    // a half-open one that misses the ping is taken over.
    protected async claimLiveSession(
        live: SessionBinding,
        owner: SessionOwner
    ): Promise<PredecessorClaim> {
        if (!sameOwner(live.owner, owner)) return {refusal: 'stream_expired'};
        const alive = await probeSocketAlive(
            live.socket,
            this.resumeRegistry.resumePolicy().probeMs
        );
        if (alive) return {refusal: 'stream_expired'};
        await this.supersedeBinding(live);
        return adoptOrDiscard(live);
    }
}
