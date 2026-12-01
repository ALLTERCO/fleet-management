import type {WebSocket} from 'ws';

export interface CallerOptions {
    sourceIp?: string;
    socket?: WebSocket;
}
