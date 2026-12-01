import type WebSocket from 'ws';
import type {WebSocketTransport} from '../services/transport/WebsocketTransport';
import type {TakeoverVerdict} from './deviceIngress/deviceConnectionSessionProof.types';

export interface AdmissionSession {
    ws: WebSocket;
    // The socket connected with a verified credential (token or certificate).
    credentialProven?: boolean;
    // What the takeover check decided before the init slot was taken.
    takeoverVerdict?: TakeoverVerdict;
    // Reused from the waiting-room gather so the socket keeps one parser.
    transport?: InstanceType<typeof WebSocketTransport> | null;
}
