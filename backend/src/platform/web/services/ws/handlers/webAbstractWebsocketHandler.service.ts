import {Injectable} from '@nestjs/common';
import WebSocket from 'ws';

import {tuning} from '../../../../config/tuning';
import * as Observability from '../../../../observability/Observability';
import {ObservabilityRecorder} from '../../../../observability/services/observabilityRecorder.service';
import {
    reportContainedFault,
    reportHandledPeerError
} from '../../../../shared/services/faultGuard';
import {getLogger} from '../../../../shared/services/logging/logger';
import {
    applyTcpKeepalive,
    extractTcpSocket
} from '../../../utils/ws/webTcpKeepalive.util';
import {AbstractWebsocketHandlerService} from '../webWebsocketHandlerState.service';
import {closeCodeLabel, trafficLabel} from '../webWebsocketTraffic.service';

import type {IncomingMessage} from 'node:http';
import type {Duplex} from 'node:stream';
import type {WebSocketExt} from '../../../types/webWebsocketHandler.types';
import type {AdmissionGate} from '../webAdmissionGate.service';
import type {WebsocketTrafficMeter} from '../webWebsocketTraffic.service';

export type {
    HeartbeatOptions,
    WebSocketExt
} from '../../../types/webWebsocketHandler.types';
export {AbstractWebsocketHandlerService};

// 5 MB cap on inbound frames — prevents OOM from oversized payloads.
// Every subclass should inherit this; merging into the constructor
// options means callers that pass {host, port, ...} keep the cap.
export const MAX_PAYLOAD_BYTES = 5 * 1024 * 1024;

type Options = ConstructorParameters<typeof WebSocket.Server>[0];

function yesNo(flag: boolean): 'yes' | 'no' {
    return flag ? 'yes' : 'no';
}

/** What AbstractWebsocketHandler offers its takers. */
export interface AbstractWebsocketHandlerContract
    extends Pick<AbstractWebsocketHandler, 'handleUpgrade' | 'close'> {}

@Injectable()
export default abstract class AbstractWebsocketHandler
    implements AbstractWebsocketHandlerContract
{
    protected _server: WebSocket.Server;
    private readonly wsService: AbstractWebsocketHandlerService;
    protected readonly recorder: ObservabilityRecorder;
    private interval: NodeJS.Timeout;
    private readonly heartbeatMs: number;
    private readonly admissionGate: AdmissionGate;
    private readonly openSockets = new Set<WebSocketExt>();
    private readonly meter: WebsocketTrafficMeter;

    constructor(
        wsService: AbstractWebsocketHandlerService,
        options: Options = {noServer: true},
        heartbeatMs?: number
    ) {
        this.wsService = wsService;
        this.recorder = wsService.recorder;
        const opts = {
            maxPayload: MAX_PAYLOAD_BYTES,
            ...(options ?? {})
        };
        this._server = new WebSocket.Server(opts);
        this.heartbeatMs = heartbeatMs ?? tuning.ws.heartbeatMs;
        this.admissionGate = wsService.admissionGate(this.constructor.name);
        this.meter = wsService.meter(trafficLabel(this.constructor.name));
        Observability.registerConnectionSource(
            trafficLabel(this.constructor.name),
            () => this.openSockets
        );
        this.wsService.logServerStart(opts.port);
        this._server.on('error', (err) => {
            this.wsService.exitOnBindError(err, opts.port);
            reportContainedFault('ws-server', err);
        });
        this.interval = this.createHeartbeat();
        this._server.on('connection', (ws: WebSocketExt, request) => {
            this.onConnection(ws, request);
        });
        this._server.on('close', () => {
            this.onServerClosed();
        });
    }

    private onConnection(ws: WebSocketExt, request: IncomingMessage): void {
        ws.isAlive = true;
        const traffic = trafficLabel(this.constructor.name);
        const compression = yesNo(
            typeof ws.extensions === 'string' &&
                ws.extensions.includes('permessage-deflate')
        );
        const compressionOffered = yesNo(
            String(
                request.headers?.['sec-websocket-extensions'] ?? ''
            ).includes('permessage-deflate')
        );
        const startedAt = performance.now();
        this.openSockets.add(ws);
        this.wsService.changeActiveConnections(traffic, 1);
        this.meter.opened(ws, compression);
        this.recorder.incrementLabeledCounter('ws_connection_events_total', {
            traffic,
            outcome: 'opened',
            compression
        });
        this.recorder.incrementLabeledCounter('ws_compression_total', {
            traffic,
            offered: compressionOffered,
            negotiated: compression
        });
        this.wsService.logWebsocketEvent({
            stage: 'connected',
            traffic,
            compressionOffered,
            compression,
            remoteIp: request.socket?.remoteAddress
        });
        this.watchSocket(ws, traffic, compression, startedAt);
        this.armTcpKeepalive(ws);
        this._handleWebsocket(ws, request);
        ws.on('pong', () => {
            ws.isAlive = true;
            ws.missedPongs = 0;
        });
    }

    // A malformed frame or a peer reset makes ws emit 'error' on this socket;
    // with no listener Node rethrows it as uncaughtException and the whole
    // instance exits. This is the outside world misbehaving, not our bug;
    // handle it quietly. One listener here covers every subclass.
    private watchSocket(
        ws: WebSocketExt,
        traffic: string,
        compression: string,
        startedAt: number
    ): void {
        ws.on('error', (err) => {
            this.recorder.incrementLabeledCounter(
                'ws_connection_events_total',
                {traffic, outcome: 'error', compression}
            );
            reportHandledPeerError('ws-socket', err);
        });
        ws.on('message', (data, isBinary) => {
            if (this.recorder.getLevel() < 2) return;
            this.meter.countMessage(compression, isBinary, data);
        });
        ws.once('close', (code) => {
            this.onSocketClosed(ws, code, traffic, compression, startedAt);
        });
    }

    private onSocketClosed(
        ws: WebSocketExt,
        code: number,
        traffic: string,
        compression: string,
        startedAt: number
    ): void {
        if (this.openSockets.delete(ws)) {
            this.wsService.changeActiveConnections(traffic, -1);
        }
        this.recorder.incrementLabeledCounter('ws_connection_events_total', {
            traffic,
            outcome: 'closed',
            compression
        });
        this.recorder.incrementLabeledCounter('ws_closes_total', {
            traffic,
            negotiated: compression,
            code: closeCodeLabel(code)
        });
        const {received, sent} = this.meter.flushSocket(ws);
        const durationMs = performance.now() - startedAt;
        this.recorder.recordRpcTiming(
            `websocket_${traffic}_lifetime`,
            durationMs
        );
        this.wsService.logWebsocketEvent({
            stage: 'closed',
            traffic,
            compression,
            code,
            durationMs: Math.round(durationMs),
            receivedBytes: received,
            sentBytes: sent
        });
    }

    private onServerClosed(): void {
        clearInterval(this.interval);
        this._flushTrafficMetrics();
        const traffic = trafficLabel(this.constructor.name);
        for (const ws of this.openSockets) {
            this.wsService.changeActiveConnections(traffic, -1);
            this.meter.forget(ws);
        }
        this.openSockets.clear();
        Observability.unregisterConnectionSource(
            trafficLabel(this.constructor.name)
        );
    }

    public handleUpgrade(
        request: IncomingMessage,
        socket: Duplex,
        head: Buffer
    ) {
        if (!this.admissionGate.tryAdmit()) {
            socket.destroy();
            return;
        }
        this._server.handleUpgrade(request, socket, head, (ws) => {
            this._server.emit('connection', ws, request);
        });
    }

    /**
     * Heartbeat listener
     * @tutorial https://github.com/websockets/ws#how-to-detect-and-close-broken-connections
     */
    private createHeartbeat() {
        const chunkSize = tuning.ws.heartbeatChunkSize;
        // unref so the heartbeat does not hold the event loop alive if the
        // server tears down without emitting 'close' (e.g. WS lib error after
        // bind succeeded — main path is the 'error' handler above, but the
        // interval should not pin the process either way).
        const interval = setInterval(() => {
            const clients = Array.from(
                this._server.clients as Set<WebSocketExt>
            );
            let offset = 0;
            let maxBuf = 0;

            // processHeartbeatClient guards itself; contain the scaffold too so
            // a throw here (or in a setImmediate re-entry) can't crash.
            const processChunk = () => {
                try {
                    const end = Math.min(offset + chunkSize, clients.length);
                    for (let i = offset; i < end; i++) {
                        const ws = clients[i];
                        if (ws.bufferedAmount > maxBuf)
                            maxBuf = ws.bufferedAmount;
                        this.wsService.processHeartbeatClient(ws, {
                            missedPongsMax: tuning.ws.heartbeatMissedPongsMax
                        });
                    }
                    offset = end;
                    if (offset < clients.length) {
                        setImmediate(processChunk);
                    } else {
                        this.wsService.recordMaxBuffered(maxBuf);
                        this._flushTrafficMetrics();
                    }
                } catch (err) {
                    reportContainedFault('ws-heartbeat', err);
                }
            };

            processChunk();
        }, this.heartbeatMs);
        interval.unref();
        return interval;
    }

    private armTcpKeepalive(ws: WebSocketExt): void {
        if (tuning.http.tcpKeepaliveDelayMs <= 0) return;
        const sock = extractTcpSocket(ws as unknown as {_socket?: any});
        if (sock) applyTcpKeepalive(sock, tuning.http.tcpKeepaliveDelayMs);
    }

    protected _flushTrafficMetrics(): void {
        this.meter.flush();
    }

    protected abstract _handleWebsocket(
        ws: WebSocketExt,
        request: IncomingMessage
    ): void;

    /** Close the underlying ws.Server so its listening socket releases.
     *  Must be awaited during graceful shutdown to free the bound port. */
    public close(): Promise<void> {
        return new Promise((resolve) => {
            this._server.close(() => resolve());
        });
    }
}
