import {Injectable} from '@nestjs/common';

import {tuning} from '../../../config';
import {ObservabilityRecorder} from '../../../observability/services/observabilityRecorder.service';
import * as Commander from '../../../rpc/services/Commander';
import {logRpcFailure} from '../../../rpc/services/rpcFailureLog';
import RpcError from '../../../rpc/types/RpcError';
import {parseIncomingJsonRpc} from '../../../rpc/types/types';
import {buildOutgoingJsonRpc} from '../../../rpc/utils/builders';
import {redactSensitiveParams} from '../../../shared/utils/paramRedaction';
import {truncateForDebugLog} from '../../../shared/utils/truncateForDebugLog';
import {enforceRateLimit} from '../webRateLimit.service';
import {ClientConnections} from './webClientConnections.service';
import {ClientRelay} from './webClientRelay.service';
import {anonymousUser} from './webDeviceRelayCheck.service';
import {safeSocketSend} from './webSafeSocketSend.service';

import type WebSocket from 'ws';
import type {Caller} from '../../../rpc/Caller';
import type {Sendable, user_t} from '../../../rpc/types';
import type {JsonRpcIncoming} from '../../../rpc/types/types';

/** What MessageHandlerService offers its takers. */
export interface MessageHandlerServiceContract
    extends Pick<
        MessageHandlerService,
        'handleMessageRaw' | 'handleIncomingMessage' | 'handleInternalCommands'
    > {}

@Injectable()
export default class MessageHandlerService
    extends ClientRelay
    implements MessageHandlerServiceContract
{
    private internalCmdCount = 0;
    private relayCmdCount = 0;
    private parseErrors = 0;

    public constructor(
        connections: ClientConnections,
        recorder: ObservabilityRecorder
    ) {
        super(connections, recorder);
        this.recorder.registerModule('wsCommands', {
            stats: () => ({
                internalCommands: this.internalCmdCount,
                relayCommands: this.relayCmdCount,
                parseErrors: this.parseErrors
            }),
            topology: {
                role: 'source',
                cluster: 'clients',
                zone: 'command_plane',
                downstreams: ['commander', 'audit'],
                label: 'WS Commands',
                description: 'Client WebSocket command handler',
                route: '/monitoring/commands'
            }
        });
    }

    /**
     * Handle one incoming messages or array of incoming messages
     * @param socket Websocket sending the command
     * @param data parsed data
     * @param user user with their permissions
     */
    handleMessageRaw(
        socket: WebSocket.WebSocket,
        data: WebSocket.RawData,
        user?: user_t
    ) {
        try {
            const parsed = JSON.parse(data.toString());
            if (typeof parsed === 'object' && Array.isArray(parsed)) {
                // maxPayload bounds bytes, not element count.
                if (parsed.length > tuning.ws.maxBatchSize) {
                    this.logger.warn(
                        'ws batch size %d exceeds max %d',
                        parsed.length,
                        tuning.ws.maxBatchSize
                    );
                    const rpcError = RpcError.InvalidRequest(
                        `batch size exceeds maximum ${tuning.ws.maxBatchSize}`
                    ).getRpcError();
                    safeSocketSend(socket, JSON.stringify(rpcError));
                    return;
                }
                for (const single of parsed) {
                    this.handleIncomingMessage(socket, single, user);
                }
                return;
            }
            this.handleIncomingMessage(socket, parsed, user);
        } catch (error) {
            this.parseErrors++;
            this.logger.warn('error json parsing ws data', {err: error});
            const rpcError = RpcError.InvalidRequest().getRpcError();
            safeSocketSend(socket, JSON.stringify(rpcError));
        }
    }

    /**
     * Handle single incoming message
     * @param socket Websocket sending the command
     * @param data parsed data
     * @param user user with their permissions
     */
    handleIncomingMessage(
        socket: Sendable | WebSocket.WebSocket,
        data: JsonRpcIncoming,
        user?: user_t
    ) {
        if (!parseIncomingJsonRpc(data)) {
            this.logger.warn('error parsing incoming ws data');
            const rpcError = RpcError.InvalidRequest().getRpcError();
            safeSocketSend(socket, JSON.stringify(rpcError));
            return;
        }

        // handle internal commands

        if (
            typeof data.dst === 'string' &&
            data.dst?.toUpperCase() === 'FLEET_MANAGER'
        ) {
            this.dispatchInternal(socket, data, user);
            return;
        }

        // Raw device relay — intentional, keep it. Lets clients call device RPC
        // methods FM has no typed wrapper for yet, and is the device-vs-FM debug
        // probe (works raw but fails via a wrapper => bug is ours). Do not gate
        // this to the typed component surface.
        if (typeof data.dst !== 'undefined') {
            this.relayCmdCount++;
            this.handleRelayCommands(socket, data, user);
            return;
        }

        this.logger.warn('unhandled ws data');
        // always respond (as per protocol)
        const rpcError = RpcError.InvalidParams().getRpcError();
        safeSocketSend(socket, JSON.stringify(rpcError));
    }

    // FM-targeted RPC: rate-limited like HTTP, then run without awaiting.
    private dispatchInternal(
        socket: Sendable | WebSocket.WebSocket,
        data: JsonRpcIncoming,
        user?: user_t
    ): void {
        // FM-targeted RPC mirrors HTTP: rate-limit before dispatch.
        try {
            enforceRateLimit(
                user?.username ?? '',
                data.method,
                user?.organizationId ?? null
            );
        } catch (err) {
            if (err instanceof RpcError) {
                safeSocketSend(
                    socket,
                    JSON.stringify(err.getRpcError(data.id))
                );
                return;
            }
            throw err;
        }
        this.internalCmdCount++;
        // Fire-and-forget: the method handles its own awaited errors, but a
        // throw in its synchronous section would otherwise escape as an
        // unhandled rejection (logged + counted, non-fatal — see
        // handleUnhandledRejection).
        this.handleInternalCommands(socket, data, user).catch((err) => {
            this.logger.error(
                'handleInternalCommands failed method:[%s]: %s',
                data.method,
                err?.message ?? err
            );
            safeSocketSend(
                socket,
                JSON.stringify({
                    jsonrpc: '2.0',
                    id: data.id,
                    src: 'FLEET_MANAGER',
                    dst: data.src,
                    error: {message: 'Internal error', code: -32000}
                })
            );
        });
    }

    /** Handle commands targeted at the Fleet Manager itself (socket, parsed data, user with permissions). */
    async handleInternalCommands(
        socket: Sendable | WebSocket.WebSocket,
        data: JsonRpcIncoming,
        user?: user_t
    ) {
        user ??= anonymousUser();
        if (user === undefined) {
            safeSocketSend(
                socket,
                JSON.stringify(
                    RpcError.Domain('PermissionDenied', {
                        message: 'No anonymous user is set up'
                    }).getRpcError(data.id)
                )
            );
            return;
        }

        const sender = await this.senderFor(socket, data, user);
        if (!sender) return;

        this.logger.debug(
            'Received %s with %s from %s:%s',
            data.method,
            truncateForDebugLog(
                redactSensitiveParams(data.method, data.params),
                tuning.ws.debugLogMaxBytes
            ),
            user.username,
            user.group
        );

        // ctx is undefined for HTTP /rpc Sendable shim (no .on).
        const ctx =
            'on' in socket
                ? this.connections.forSocket(socket as WebSocket.WebSocket)
                : undefined;

        await this.execInternal(socket, data, sender, ctx);
    }

    private async execInternal(
        socket: Sendable | WebSocket.WebSocket,
        data: JsonRpcIncoming,
        sender: Caller,
        ctx: ReturnType<ClientConnections['forSocket']>
    ): Promise<void> {
        const params = data.params;
        try {
            const result = await Commander.exec(
                sender,
                data.method,
                params,
                ctx
            );
            safeSocketSend(
                socket,
                JSON.stringify(buildOutgoingJsonRpc(data.id, data.src, result))
            );
        } catch (err: any) {
            this.logExecFailure(err, data, sender);
            // Forward the full error envelope — Commander throws the result
            // of `RpcError.getErrorObject()`, which carries `data.details`
            // (resourceType, operation, cause, etc.) for domain errors.
            // Dropping it here previously hid that context from clients and
            // broke `isResourceNotFound(err, type)` style matchers.
            const errorPayload: Record<string, unknown> = {
                message: err?.message ?? 'Internal error',
                code: err?.code ?? -1
            };
            if (err?.data !== undefined) errorPayload.data = err.data;
            safeSocketSend(
                socket,
                JSON.stringify({
                    jsonrpc: '2.0',
                    id: data.id,
                    src: 'FLEET_MANAGER',
                    dst: data.src,
                    error: errorPayload
                })
            );
        }
    }

    private logExecFailure(
        err: unknown,
        data: JsonRpcIncoming,
        sender: Caller
    ): void {
        logRpcFailure(
            this.logger,
            err,
            {
                method: data.method,
                knownMethod: Commander.knownMethodName(data.method),
                params: truncateForDebugLog(
                    redactSensitiveParams(data.method, data.params),
                    tuning.ws.debugLogMaxBytes
                )
            },
            Commander.logScopeFor(sender)
        );
    }
}
