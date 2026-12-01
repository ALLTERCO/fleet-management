import {tuning} from '@platform/config/tuning';
import RpcError from '@platform/rpc/types/RpcError';
import {getLogger} from '@platform/shared/services/logging/logger';

import {requestId} from '../../utils/deviceConnectionHttpTransport.util';
import {RpcTransport} from './RpcTransport';

import type {DeviceSource} from '@contracts/deviceSource';

export class HttpTransport extends RpcTransport {
    private readonly httpLogger = getLogger();
    public override name: DeviceSource = 'local';
    #deviceIp: string;

    constructor(deviceIp: string) {
        super();
        this.#deviceIp = deviceIp;
    }

    protected async _sendRPC(params: string): Promise<void> {
        try {
            const res: Response = await fetch(`http://${this.#deviceIp}/rpc`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: params,
                // Close the socket when the sweep gives up, or a silent device holds it until OS timeout
                signal: AbortSignal.timeout(tuning.rpc.rpcTimeoutMs)
            });
            if (!res.ok) {
                throw new Error(`StatusCode:${res.status}`);
            }
            const message = await res.json();
            this.parseMessage(JSON.stringify(message));
        } catch (error) {
            this.httpLogger.error(
                'Failed to send rpc to ip=[%s]',
                this.#deviceIp,
                (error as Error).message
            );
            this._eventEmitter.emit('err', error);
            // Tag with the request id so parseMessage rejects the waiting promise now, not at sweep
            const reqId = requestId(params);
            this.parseMessage(
                JSON.stringify(RpcError.DeviceNotFound().getRpcError(reqId))
            );
        }
    }
}
