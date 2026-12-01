import type {Redis} from 'ioredis';
import type WebSocket from 'ws';
import type {ConsumerLoopHandle} from '../../redis/services/redisStreamConsumerLoop.service';
import type {ConnectionContext} from '../services/ws/webConnectionContext.service';
import type {SessionSink} from '../services/ws/webInMemorySessionSink.service';
import type {SessionCapture} from '../services/ws/webSessionCapture.service';
import type {SessionEventStream} from '../services/ws/webSessionEventStream.service';
import type {SessionOwner} from '../services/ws/webSessionResumeRegistry.service';

export interface SessionBinding {
    socket: WebSocket;
    owner: SessionOwner;
    sink: SessionSink;
    capture: SessionCapture;
    connectionId: string;
    /** Ends capture and deletes the stream. */
    discard: () => Promise<void>;
    stream?: SessionEventStream;
    sender?: ConsumerLoopHandle;
    readerClient?: Redis;
    /** A resuming socket took this session over; it must not park. */
    superseded?: boolean;
}

export interface SessionStreamRequest {
    connectionId?: string;
    lastSeenStreamId?: string;
}

export interface SessionStreamResult {
    sink: SessionSink;
    /** Subscription listeners record only while this accepts. */
    capture: SessionCapture;
    connectionId: string;
    resyncRequired?: 'no_offset' | 'stream_expired' | 'stream_trimmed';
    mode: 'redis' | 'inmemory';
}

export type ResyncReason = NonNullable<SessionStreamResult['resyncRequired']>;

export interface RedisAttachInput {
    ctx: ConnectionContext;
    req: SessionStreamRequest;
    owner: SessionOwner;
    cmd: Redis;
    readerClient: Redis;
}

export interface ResumePlan {
    connectionId: string;
    resyncRequired?: ResyncReason;
    predecessor?: SessionCapture;
}

export interface PredecessorClaim {
    capture?: SessionCapture;
    refusal?: ResyncReason;
}

export interface BindingSnapshotRecord {
    socket: WebSocket;
    connectionId: string;
}
