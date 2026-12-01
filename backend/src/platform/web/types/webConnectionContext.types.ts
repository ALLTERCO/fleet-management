import type {WebSocket} from 'ws';
import type {Caller} from '../../rpc/Caller';

/** What the index sees of a registered connection. */
export interface ConnectionHandle {
    readonly socket: WebSocket;
    readonly connectionId: string;
}

/** What one connection needs from the process-wide index it is registered in. */
export interface ConnectionIndex {
    register(ctx: ConnectionHandle): void;
    unregister(ctx: ConnectionHandle): void;
    indexScope(ctx: ConnectionHandle, scopeId: string | undefined): void;
    unindexScope(ctx: ConnectionHandle, scopeId: string | undefined): void;
    indexUser(ctx: ConnectionHandle, userId: string | undefined): void;
    unindexUser(ctx: ConnectionHandle, userId: string | undefined): void;
    closeScope(scopeId: string): number;
}

export interface ConnectionContextOptions {
    connections: ConnectionIndex;
    socket: WebSocket;
    sender: Caller;
    token?: string;
    sourceIp?: string;
}

export interface ConnectionEvent {
    kind: 'rpc' | 'event' | 'patch';
    method: string;
    ts: number;
    ms?: number;
}
