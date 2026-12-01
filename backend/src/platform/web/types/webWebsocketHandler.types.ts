import type WebSocket from 'ws';

export type WebSocketExt = WebSocket.WebSocket & {
    isAlive: boolean;
    /** Consecutive heartbeat cycles where pong was not received */
    missedPongs?: number;
    /** Attached by WebSocketTransport for pending-RPC awareness */
    __rpcTransport?: {pendingRpcCount: number};
};

export interface HeartbeatOptions {
    missedPongsMax: number;
}
