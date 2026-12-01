import {RpcTransport} from './RpcTransport';

import type {DeviceSource} from '@contracts/deviceSource';
import type WebSocket from 'ws';

export class WebSocketTransport extends RpcTransport {
    public override name: DeviceSource = 'ws';
    #ws: WebSocket;
    #torn = false;
    // Named so tearDown can detach exactly these — the socket is co-owned.
    #onClose = () => this.#tearDown();
    #onError = (e: unknown) => this._eventEmitter.emit('err', e);
    #onMessage = (m: unknown) => this.parseMessage(m);

    constructor(ws: WebSocket) {
        super();
        this.#ws = ws;
        // Heartbeat probes pending RPCs through this back-reference.
        (
            ws as WebSocket & {__rpcTransport?: {pendingRpcCount: number}}
        ).__rpcTransport = this;
        // Drop and destroy() share one idempotent tearDown: RPCs reject at once, listeners freed
        ws.on('close', this.#onClose);
        ws.on('error', this.#onError);
        ws.on('message', this.#onMessage);
    }

    protected _sendRPC(params: string) {
        this.#ws.send(params);
    }

    public override destroy(): void {
        this.#tearDown();
    }

    #tearDown(): void {
        if (this.#torn) return;
        this.#torn = true;
        super.destroy();
        this._eventEmitter.emit('close');
        // Detach only ours: removeAllListeners() would strip the ingress registry's close handler
        this.#ws.removeListener('close', this.#onClose);
        this.#ws.removeListener('error', this.#onError);
        this.#ws.removeListener('message', this.#onMessage);
        this.#ws.close();
    }
}
