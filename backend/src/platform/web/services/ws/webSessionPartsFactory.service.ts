import {Injectable} from '@nestjs/common';

import {ObservabilityRecorder} from '../../../observability/services/observabilityRecorder.service';
import {InMemorySessionSink} from './webInMemorySessionSink.service';
import {SessionCapture} from './webSessionCapture.service';
import {SessionEventStream} from './webSessionEventStream.service';

import type {WebSocket} from 'ws';
import type {ClientConnections} from './webClientConnections.service';

/** What SessionPartsFactory offers its takers. */
export interface SessionPartsFactoryContract
    extends Pick<
        SessionPartsFactory,
        'eventStream' | 'capture' | 'memorySink'
    > {}

/** Builds the per-session pieces the session stream registry binds to a socket. */
@Injectable()
export class SessionPartsFactory implements SessionPartsFactoryContract {
    constructor(private readonly recorder: ObservabilityRecorder) {}

    eventStream(
        opts: ConstructorParameters<typeof SessionEventStream>[0]
    ): SessionEventStream {
        return new SessionEventStream(opts, this.recorder);
    }

    capture(
        opts: ConstructorParameters<typeof SessionCapture>[0]
    ): SessionCapture {
        return new SessionCapture(opts);
    }

    memorySink(
        socket: WebSocket,
        connectionId: string,
        connections: ClientConnections
    ): InMemorySessionSink {
        return new InMemorySessionSink(
            socket,
            connectionId,
            connections,
            this.recorder
        );
    }
}
