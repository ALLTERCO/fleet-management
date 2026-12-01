import type WebSocket from 'ws';

type TakeoverAction = 'register' | 'replace' | 'refuse';

export interface TakeoverVerdict {
    action: TakeoverAction;
    // The socket that held the id when the verdict was made.
    incumbent: WebSocket | null;
}
