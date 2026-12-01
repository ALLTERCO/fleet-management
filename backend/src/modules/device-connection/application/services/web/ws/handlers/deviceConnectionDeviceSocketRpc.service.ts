import {Injectable} from '@nestjs/common';
import {LoggerFactory} from '@platform/shared/services/logging/loggerFactory';

import type {CategoryLogger} from '@platform/shared/services/logging/logger';
import type WebSocket from 'ws';

interface DeviceSocketRpcRequest {
    method: string;
    label: string;
    timeoutMs: number;
}

/** What DeviceConnectionDeviceSocketRpcService offers its takers. */
interface DeviceSocketRpcContract
    extends Pick<
        DeviceConnectionDeviceSocketRpcService,
        'sendRpcOverDeviceSocket'
    > {}

/** Sends JSON-RPC requests to connected devices over their raw sockets; owns the process-wide rpc id counter. */
@Injectable()
export class DeviceConnectionDeviceSocketRpcService
    implements DeviceSocketRpcContract
{
    private readonly logger: CategoryLogger;

    private readonly RPC_ID_MIN = 0x40000000;

    private readonly RPC_ID_MAX = 0x7ffffffe;

    private nextRpcId = this.RPC_ID_MIN;

    public constructor(loggers: LoggerFactory) {
        this.logger = loggers.get('deviceSocketRpc');
    }

    // Result over the raw socket, null on error/timeout/closed; used by enrichment and probe
    public sendRpcOverDeviceSocket(
        ws: WebSocket,
        request: DeviceSocketRpcRequest
    ): Promise<unknown | null> {
        if (ws.readyState !== ws.OPEN) return Promise.resolve(null);
        const id = this.takeRpcId();

        return new Promise((resolve) => {
            let settled = false;
            const finish = (value: unknown | null) => {
                if (settled) return;
                settled = true;
                ws.removeListener('message', onMessage);
                ws.removeListener('close', onClose);
                ws.removeListener('error', onClose);
                clearTimeout(timer);
                resolve(value);
            };

            const onMessage = (data: Buffer | string) => {
                const reply = this.readRpcReply(data, id, request);
                if (reply !== undefined) finish(reply);
            };
            // Short-circuit on socket death so the listener clears promptly, not at full timeout
            const onClose = () => finish(null);
            const timer = setTimeout(() => finish(null), request.timeoutMs);

            ws.on('message', onMessage);
            ws.once('close', onClose);
            ws.once('error', onClose);

            this.sendRpcRequest(ws, request, id, finish);
        });
    }

    private takeRpcId(): number {
        const id = this.nextRpcId;
        this.nextRpcId =
            this.nextRpcId >= this.RPC_ID_MAX
                ? this.RPC_ID_MIN
                : this.nextRpcId + 1;
        return id;
    }

    // undefined when the frame isn't the reply, null on device error, else the result
    private readRpcReply(
        data: Buffer | string,
        id: number,
        request: DeviceSocketRpcRequest
    ): unknown | null | undefined {
        let msg: {
            id?: number;
            error?: {message?: string};
            result?: unknown;
        };
        try {
            msg = JSON.parse(data.toString());
        } catch {
            return undefined;
        }
        if (msg?.id !== id) return undefined;
        if (msg.error) {
            this.logger.debug(
                '%s for %s returned error: %s',
                request.method,
                request.label,
                msg.error?.message ?? 'unknown'
            );
            return null;
        }
        return msg.result ?? null;
    }

    private sendRpcRequest(
        ws: WebSocket,
        request: DeviceSocketRpcRequest,
        id: number,
        finish: (value: null) => void
    ): void {
        try {
            ws.send(
                JSON.stringify({
                    jsonrpc: '2.0',
                    id,
                    src: 'FLEET_MANAGER',
                    method: request.method
                })
            );
        } catch (error) {
            this.logger.warn(
                'Failed to send %s for %s',
                request.method,
                request.label,
                {err: error}
            );
            finish(null);
        }
    }
}
