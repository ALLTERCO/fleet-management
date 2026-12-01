// Per-handler traffic accounting for the websocket servers: wire bytes read from the TCP socket and
// inbound message sizes, flushed to the counters on the heartbeat and when a socket closes.

import {Injectable} from '@nestjs/common';
import {type RawData} from 'ws';

import {tuning} from '../../../config/tuning';
import {ObservabilityRecorder} from '../../../observability/services/observabilityRecorder.service';
import {extractTcpSocket} from '../../utils/ws/webTcpKeepalive.util';
import {AdmissionGate} from './webAdmissionGate.service';

import type {WebSocketExt} from '../../types/webWebsocketHandler.types';

type MessageFormat = 'text' | 'binary';
type MessageSizeBucket = 'le_1k' | 'le_16k' | 'le_256k' | 'le_1m' | 'gt_1m';
const MESSAGE_FORMATS: readonly MessageFormat[] = ['text', 'binary'];
const MESSAGE_SIZE_BUCKETS: readonly MessageSizeBucket[] = [
    'le_1k',
    'le_16k',
    'le_256k',
    'le_1m',
    'gt_1m'
];

export function trafficLabel(
    handlerName: string
): 'client' | 'device' | 'unknown' {
    if (handlerName === 'ClientWebsocketHandler') return 'client';
    if (handlerName === 'ShellyWebsocketHandler') return 'device';
    return 'unknown';
}

export function closeCodeLabel(code: number): string {
    if (code >= 3000 && code <= 4999) return 'application';
    if (code >= 1000 && code <= 1015) return String(code);
    return 'other';
}

function rawDataBytes(data: RawData): number {
    if (Array.isArray(data)) {
        return data.reduce((total, chunk) => total + chunk.byteLength, 0);
    }
    return data.byteLength;
}

function messageSizeBucketIndex(bytes: number): number {
    if (bytes <= 1024) return 0;
    if (bytes <= 16 * 1024) return 1;
    if (bytes <= 256 * 1024) return 2;
    if (bytes <= 1024 * 1024) return 3;
    return 4;
}

interface WireState {
    traffic: string;
    negotiated: string;
    tcp: ReturnType<typeof extractTcpSocket>;
    lastRead: number;
    lastWritten: number;
    totalRead: number;
    totalWritten: number;
}

/** What WebsocketTrafficMeter offers the handler that owns it. */
export interface WebsocketTrafficMeterContract
    extends Pick<
        WebsocketTrafficMeter,
        'opened' | 'countMessage' | 'flushSocket' | 'forget' | 'flush'
    > {}

@Injectable()
export class WebsocketTrafficMeter implements WebsocketTrafficMeterContract {
    private readonly wireStates = new Map<WebSocketExt, WireState>();
    private readonly messageBytes = new Float64Array(4);
    private readonly messageCounts = new Float64Array(20);

    constructor(
        private readonly traffic: string,
        private readonly recorder: ObservabilityRecorder
    ) {}

    /** Starts the wire count of a socket that just connected. */
    opened(ws: WebSocketExt, negotiated: string): void {
        const tcp = extractTcpSocket(ws as unknown as {_socket?: any});
        this.wireStates.set(ws, {
            traffic: this.traffic,
            negotiated,
            tcp,
            lastRead: tcp?.bytesRead ?? 0,
            lastWritten: tcp?.bytesWritten ?? 0,
            totalRead: 0,
            totalWritten: 0
        });
    }

    countMessage(compression: string, isBinary: boolean, data: RawData): void {
        const bytes = rawDataBytes(data);
        const negotiatedIndex = compression === 'yes' ? 1 : 0;
        const formatIndex = isBinary ? 1 : 0;
        this.messageBytes[negotiatedIndex * 2 + formatIndex] += bytes;
        this.messageCounts[
            negotiatedIndex * 10 +
                formatIndex * 5 +
                messageSizeBucketIndex(bytes)
        ]++;
    }

    /** Flushes one socket's wire bytes and forgets it; returns what it moved in all. */
    flushSocket(ws: WebSocketExt): {received: number; sent: number} {
        const moved = this.flushWire(ws);
        this.wireStates.delete(ws);
        return moved;
    }

    forget(ws: WebSocketExt): void {
        this.wireStates.delete(ws);
    }

    /** Flushes the wire bytes of every socket and the message counts. */
    flush(): void {
        this.flushWire();
        const traffic = this.traffic;
        for (let negotiatedIndex = 0; negotiatedIndex < 2; negotiatedIndex++) {
            const negotiated = negotiatedIndex === 1 ? 'yes' : 'no';
            for (let formatIndex = 0; formatIndex < 2; formatIndex++) {
                const format = MESSAGE_FORMATS[formatIndex];
                const byteIndex = negotiatedIndex * 2 + formatIndex;
                const bytes = this.messageBytes[byteIndex];
                this.messageBytes[byteIndex] = 0;
                if (bytes > 0) {
                    this.recorder.incrementLabeledCounter(
                        'ws_message_bytes_total',
                        {traffic, direction: 'inbound', format, negotiated},
                        bytes
                    );
                }
                for (let sizeIndex = 0; sizeIndex < 5; sizeIndex++) {
                    const countIndex =
                        negotiatedIndex * 10 + formatIndex * 5 + sizeIndex;
                    const count = this.messageCounts[countIndex];
                    this.messageCounts[countIndex] = 0;
                    if (count <= 0) continue;
                    this.recorder.incrementLabeledCounter(
                        'ws_message_size_bucket_total',
                        {
                            traffic,
                            direction: 'inbound',
                            format,
                            size: MESSAGE_SIZE_BUCKETS[sizeIndex],
                            negotiated
                        },
                        count
                    );
                }
            }
        }
    }

    private flushWire(ws?: WebSocketExt): {received: number; sent: number} {
        let received = 0;
        let sent = 0;
        const entries = ws
            ? ([[ws, this.wireStates.get(ws)]] as const)
            : this.wireStates.entries();
        for (const [, state] of entries) {
            if (!state) continue;
            const nextRead = state.tcp?.bytesRead ?? state.lastRead;
            const nextWritten = state.tcp?.bytesWritten ?? state.lastWritten;
            const readDelta = Math.max(0, nextRead - state.lastRead);
            const writtenDelta = Math.max(0, nextWritten - state.lastWritten);
            state.lastRead = nextRead;
            state.lastWritten = nextWritten;
            state.totalRead += readDelta;
            state.totalWritten += writtenDelta;
            received += ws ? state.totalRead : readDelta;
            sent += ws ? state.totalWritten : writtenDelta;
            this.countWire(state, 'inbound', readDelta);
            this.countWire(state, 'outbound', writtenDelta);
        }
        return {received, sent};
    }

    private countWire(
        state: WireState,
        direction: 'inbound' | 'outbound',
        delta: number
    ): void {
        if (delta <= 0) return;
        this.recorder.incrementLabeledCounter(
            'ws_wire_bytes_total',
            {
                traffic: state.traffic,
                direction,
                negotiated: state.negotiated
            },
            delta
        );
    }
}

/** What WebsocketHandlerPartsFactory offers its takers. */
export interface WebsocketHandlerPartsFactoryContract
    extends Pick<WebsocketHandlerPartsFactory, 'meter' | 'admissionGate'> {}

/** Builds the per-handler parts a websocket server owns. */
@Injectable()
export class WebsocketHandlerPartsFactory
    implements WebsocketHandlerPartsFactoryContract
{
    constructor(private readonly recorder: ObservabilityRecorder) {}

    meter(traffic: string): WebsocketTrafficMeter {
        return new WebsocketTrafficMeter(traffic, this.recorder);
    }

    admissionGate(label: string): AdmissionGate {
        return new AdmissionGate(
            {label, capPerSec: tuning.ws.admissionMaxPerSec},
            this.recorder
        );
    }
}
