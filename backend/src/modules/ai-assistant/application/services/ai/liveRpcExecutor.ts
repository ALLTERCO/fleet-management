// Goes through MessageHandler so permissions and audit apply; error envelopes are rethrown

import {Injectable} from '@nestjs/common';
import {enforceRateLimit} from '@platform/web/services/webRateLimit.service';
import MessageHandlerService from '@platform/web/services/ws/webMessageHandler.service';

import {collectingSendable} from '../../utils/aiAssistantLiveRpcExecutor.util';
import {rpcErrorToMcpError} from '../../utils/aiAssistantLiveRpcExecutorAi.util';

import type {user_t} from '@platform/rpc/types';
import type {JsonRpcIncoming} from '@platform/rpc/types/types';
import type {Captured} from '../../types/aiAssistantLiveRpcExecutor.types';

/** Runs one internal RPC as a user; every MCP live tool goes through it. */
interface LiveRpcRunner {
    runRpcAsUser(
        user: user_t,
        method: string,
        params: Record<string, unknown>
    ): Promise<unknown>;
}

@Injectable()
export class LiveRpcExecutor implements LiveRpcRunner {
    // Stateless dispatcher; builds a per-call CommandSender from the user.
    public constructor(
        private readonly messageHandler: MessageHandlerService
    ) {}

    public async runRpcAsUser(
        user: user_t,
        method: string,
        params: Record<string, unknown>
    ): Promise<unknown> {
        enforceRateLimit(user.username, method, user.organizationId ?? null);
        const captured: Captured = {};
        const msg: JsonRpcIncoming = {
            id: 0,
            src: 'FLEET_MANAGER',
            method,
            params
        };
        await this.messageHandler.handleInternalCommands(
            collectingSendable(captured),
            msg,
            user
        );
        if (captured.error) {
            throw rpcErrorToMcpError(captured.error, method);
        }
        return captured.result;
    }
}
