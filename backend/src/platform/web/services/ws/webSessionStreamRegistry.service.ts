// Lazily attaches a session sink (Redis-backed or in-memory fallback)
// to a ConnectionContext, resuming a parked or half-open session if asked.
import {randomUUID} from 'node:crypto';

import {Injectable} from '@nestjs/common';

import {tuning} from '../../../config';
import {ObservabilityRecorder} from '../../../observability/services/observabilityRecorder.service';
import {getSharedRedis} from '../../../redis/RedisClients';
import {SingleFlight} from '../../../shared/services/singleFlight';
import {ClientConnections} from './webClientConnections.service';
import {ClientSubscriptionRegistry} from './webClientSubscriptionRegistry.service';
import {KeyedSerialQueue} from './webKeyedSerialQueue.service';
import {PendingSubscriptionRestore} from './webPendingSubscriptionRestore.service';
import {
    bindFilterRestore,
    captureSink,
    discardStream,
    freshPlan,
    inMemoryResyncReason,
    recordResync,
    resultOf,
    SessionBindings,
    WS_OPEN
} from './webSessionBindings.service';
import {SessionPartsFactory} from './webSessionPartsFactory.service';
import {
    type SessionOwner,
    SessionResumeRegistry
} from './webSessionResumeRegistry.service';
import {SessionStreamSender} from './webSessionStreamSender.service';

import type WebSocket from 'ws';
import type {
    RedisAttachInput,
    ResumePlan,
    ResyncReason,
    SessionBinding,
    SessionStreamRequest,
    SessionStreamResult
} from '../../types/webSessionStreamRegistry.types';
import type {ConnectionContext} from './webConnectionContext.service';

export type {
    BindingSnapshotRecord,
    SessionStreamRequest,
    SessionStreamResult
} from '../../types/webSessionStreamRegistry.types';

function ownerOf(ctx: ConnectionContext): SessionOwner {
    return {
        userId: ctx.sender.getUserId() ?? 'anonymous',
        organizationId: ctx.sender.getOrganizationId()
    };
}

async function checkRetainedStream(
    parts: SessionPartsFactory,
    input: RedisAttachInput,
    connectionId: string
): Promise<ResyncReason | undefined> {
    const stream = parts.eventStream({
        userId: input.owner.userId,
        organizationId: input.owner.organizationId,
        connectionId,
        client: input.cmd
    });
    if (!(await stream.keyExists())) return 'stream_expired';
    const {lastSeenStreamId} = input.req;
    if (!lastSeenStreamId) return undefined;
    const stale = await stream.streamIdIsStale(lastSeenStreamId);
    return stale ? 'stream_trimmed' : undefined;
}

/** What SessionStreamRegistry offers its takers. */
export interface SessionStreamRegistryContract
    extends Pick<
        SessionStreamRegistry,
        'snapshotBindings' | 'getSessionStream'
    > {}

@Injectable()
export class SessionStreamRegistry
    extends SessionBindings
    implements SessionStreamRegistryContract
{
    private readonly inflight = new SingleFlight<
        WebSocket,
        SessionStreamResult
    >('ws_session_stream');

    constructor(
        subscriptions: ClientSubscriptionRegistry,
        pendingRestore: PendingSubscriptionRestore,
        private readonly sender: SessionStreamSender,
        private readonly connections: ClientConnections,
        queue: KeyedSerialQueue,
        resumeRegistry: SessionResumeRegistry,
        private readonly parts: SessionPartsFactory,
        recorder: ObservabilityRecorder
    ) {
        super(subscriptions, pendingRestore, queue, resumeRegistry, recorder);
    }

    async getSessionStream(
        ctx: ConnectionContext,
        req: SessionStreamRequest = {}
    ): Promise<SessionStreamResult> {
        const bound = this.bindings.get(ctx.socket);
        if (bound) return resultOf(bound);
        return this.inflight.run(ctx.socket, async () => {
            const existing = this.bindings.get(ctx.socket);
            if (existing) return resultOf(existing);
            if (tuning.redis.disabled) {
                return this.attachInMemorySink(ctx, req);
            }
            // Try Redis-backed path; fall back to in-memory on any failure.
            try {
                return await this.attachRedisStream(ctx, req);
            } catch (err) {
                this.recorder.incrementCounter(
                    'event_redis_unavailable_fallback'
                );
                this.logger.warn(
                    'Redis unavailable for session stream — falling back to in-memory passthrough',
                    {err}
                );
                return this.attachInMemorySink(ctx, req);
            }
        });
    }

    private async attachRedisStream(
        ctx: ConnectionContext,
        req: SessionStreamRequest
    ): Promise<SessionStreamResult> {
        const {cmd} = getSharedRedis();
        // Writer ops are all fast and non-blocking — they ride the shared cmd
        // client. Only the reader gets a dedicated connection: it runs
        // XREADGROUP BLOCK, which must never queue ahead of request-path
        // commands on a shared connection.
        const readerClient = this.duplicateBlockingReader(cmd);
        const input = {ctx, req, owner: ownerOf(ctx), cmd, readerClient};
        try {
            return await this.withResumeLock(input, () =>
                this.bindRedisSession(input)
            );
        } catch (error) {
            if (readerClient !== cmd)
                await this.closeRedisClient(readerClient, 'reader');
            throw error;
        }
    }

    private async bindRedisSession(
        input: RedisAttachInput
    ): Promise<SessionStreamResult> {
        const plan = await this.planResume(input);
        try {
            return await this.openRedisBinding(input, plan);
        } catch (error) {
            plan.predecessor?.release();
            throw error;
        }
    }

    private async planResume(input: RedisAttachInput): Promise<ResumePlan> {
        const {connectionId, lastSeenStreamId} = input.req;
        if (!connectionId) {
            return freshPlan(lastSeenStreamId ? 'no_offset' : undefined);
        }
        const claim = await this.claimPredecessor(input, connectionId);
        if (claim.refusal) return freshPlan(claim.refusal);
        const streamGap = await checkRetainedStream(
            this.parts,
            input,
            connectionId
        );
        if (streamGap === 'stream_expired') {
            claim.capture?.release();
            return freshPlan(streamGap);
        }
        return {
            connectionId,
            resyncRequired: streamGap,
            predecessor: claim.capture
        };
    }

    private async openRedisBinding(
        input: RedisAttachInput,
        plan: ResumePlan
    ): Promise<SessionStreamResult> {
        const {ctx, req, owner, cmd, readerClient} = input;
        const stream = this.parts.eventStream({
            userId: owner.userId,
            organizationId: owner.organizationId,
            connectionId: plan.connectionId,
            client: cmd,
            readerClient
        });
        recordResync(plan.resyncRequired);
        const lastSeenStreamId = plan.resyncRequired
            ? undefined
            : req.lastSeenStreamId;
        await stream.ensureGroup(lastSeenStreamId ?? '$');
        // XGROUP MKSTREAM creates the key with no TTL and append() no longer
        // refreshes it — arm it now so a session whose socket never opens
        // cannot leak the key.
        await stream.touch();
        const capture = this.parts.capture({
            maxGapEvents: this.resumeRegistry.resumePolicy().maxGapEvents,
            ownerMayReceive: () => ctx.isResumable
        });
        if (plan.predecessor) capture.adoptPredecessor(plan.predecessor);
        const binding: SessionBinding = {
            socket: ctx.socket,
            owner,
            capture,
            connectionId: plan.connectionId,
            stream,
            sink: captureSink(capture, stream),
            discard: () => discardStream(capture, stream),
            sender: this.sender.startSessionSender({
                socket: ctx.socket,
                stream,
                lastSeenStreamId
            }),
            readerClient: readerClient === cmd ? undefined : readerClient
        };
        this.registerRedisBinding(input, plan, binding);
        return resultOf(binding, plan.resyncRequired);
    }

    private attachInMemorySink(
        ctx: ConnectionContext,
        req: SessionStreamRequest = {}
    ): SessionStreamResult {
        const owner = ownerOf(ctx);
        const connectionId = randomUUID();
        const sink = this.parts.memorySink(
            ctx.socket,
            connectionId,
            this.connections
        );
        // Nothing outlives the socket here, so the gap is never captured.
        const capture = this.parts.capture({
            maxGapEvents: 0,
            ownerMayReceive: () => ctx.socket.readyState === WS_OPEN
        });
        const binding: SessionBinding = {
            socket: ctx.socket,
            owner,
            sink,
            capture,
            connectionId,
            discard: async () => capture.release()
        };
        this.bindings.set(ctx.socket, binding);
        ctx.holdAfterClose(capture.released);
        bindFilterRestore(
            this.subscriptions,
            this.pendingRestore,
            ctx.socket,
            owner.userId,
            connectionId,
            req.connectionId
        );
        ctx.onClose(async () => {
            this.bindings.delete(ctx.socket);
            this.subscriptions.forgetConnectionId(ctx.socket);
            capture.release();
            await sink.drop();
        });
        const resyncRequired = inMemoryResyncReason(req);
        recordResync(resyncRequired);
        return resultOf(binding, resyncRequired);
    }
}
