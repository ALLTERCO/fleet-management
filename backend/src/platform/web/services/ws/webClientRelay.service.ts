// What a client socket may send to a device or to itself: the relay of a command to a connected device
// (rate limit, relay policy, permission check, audit) and the sender a command runs as.

import {Injectable} from '@nestjs/common';

import {tuning} from '../../../config';
import {ObservabilityRecorder} from '../../../observability/services/observabilityRecorder.service';
import RpcError from '../../../rpc/types/RpcError';
import {buildOutgoingJsonRpc} from '../../../rpc/utils/builders';
import {assertFirmwareMethodAllowed} from '../../../rpc/utils/firmwareMethodGuard';
import {getLogger} from '../../../shared/services/logging/logger';
import {redactSensitiveParams} from '../../../shared/utils/paramRedaction';
import {truncateForDebugLog} from '../../../shared/utils/truncateForDebugLog';
import {senderFromUser} from '../../utils/webSenderFromRequest.util';
import {enforceRateLimit} from '../webRateLimit.service';
import {ClientConnections} from './webClientConnections.service';
import {
    anonymousUser,
    assertMayRelay,
    canExecuteOnDevice,
    findDevice
} from './webDeviceRelayCheck.service';
import {auditRelay} from './webRelayAudit.service';
import {safeSocketSend} from './webSafeSocketSend.service';

import type WebSocket from 'ws';
import type {Caller} from '../../../rpc/Caller';
import type {Sendable, user_t} from '../../../rpc/types';
import type {JsonRpcIncoming} from '../../../rpc/types/types';

/** What ClientRelay offers the message handler built on it. */
export interface ClientRelayContract extends Pick<ClientRelay, never> {}

@Injectable()
export class ClientRelay implements ClientRelayContract {
    protected readonly logger = getLogger('message-handler');

    constructor(
        protected readonly connections: ClientConnections,
        protected readonly recorder: ObservabilityRecorder
    ) {}

    /**
     * Relay one or more commands to connected devices
     * @param socket Websocket sending the command
     * @param data parsed data
     */
    protected handleRelayCommands(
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
        if (typeof data.dst === 'string') {
            void this.singleRelayCommand(socket, data.dst, data, user);
        } else if (typeof data.dst === 'object' && Array.isArray(data.dst)) {
            const targets = data.dst.filter(
                (dst): dst is string => typeof dst === 'string'
            );
            // Bound the fan-out: an unbounded dst array amplifies into N authz
            // checks before any rate limit applies.
            if (targets.length > tuning.ws.maxBatchSize) {
                const rpcError = RpcError.InvalidRequest(
                    `relay target count exceeds maximum ${tuning.ws.maxBatchSize}`
                ).getRpcError(data.id);
                safeSocketSend(socket, JSON.stringify(rpcError));
                return;
            }
            for (const dst of targets) {
                void this.singleRelayCommand(socket, dst, data, user);
            }
        } else {
            const rpcError =
                RpcError.InvalidRequest('Bad dst argument').getRpcError();
            safeSocketSend(socket, JSON.stringify(rpcError));
        }
    }

    /**
     * Relay an rpc command to connected device
     * @param socket Websocket sending the command
     * @param data parsed data
     * @param shellyID id of the receiver
     */
    private async singleRelayCommand(
        socket: Sendable | WebSocket.WebSocket,
        shellyID: string,
        data: JsonRpcIncoming,
        user: user_t
    ) {
        this.logger.debug(
            'MessageHandler.singleRelayCommand dst=%s method=%s params=%s',
            shellyID,
            data.method,
            truncateForDebugLog(
                redactSensitiveParams(data.method, data.params),
                tuning.ws.debugLogMaxBytes
            )
        );
        if (!this.relayAllowed(socket, data, user)) return;
        const shelly = findDevice(shellyID);
        if (shelly === undefined) {
            const rpcError = RpcError.DeviceNotFound().getRpcError(data.id);
            safeSocketSend(socket, JSON.stringify(rpcError));
            return;
        }

        const ws = 'on' in socket ? (socket as WebSocket.WebSocket) : undefined;
        // Fail closed: every relay is permission-checked. canExecuteOnDevice
        // denies on internal error, so it never throws into this void relay.
        if (!(await canExecuteOnDevice(user, shellyID, ws))) {
            const rpcError = RpcError.Domain('PermissionDenied', {
                message: 'Permission denied for device',
                details: {resourceType: 'device', identifier: shellyID}
            }).getRpcError(data.id);
            safeSocketSend(socket, JSON.stringify(rpcError));
            return;
        }

        this.forwardToDevice(socket, shelly, shellyID, data, user);
    }

    // Rate limit, then relay policy; answers the caller and returns false when refused.
    private relayAllowed(
        socket: Sendable | WebSocket.WebSocket,
        data: JsonRpcIncoming,
        user: user_t
    ): boolean {
        // Throttle before the existence and permission checks so a flood of
        // denied or unknown-device relays can't amplify.
        try {
            enforceRateLimit(
                user.username,
                data.method,
                user.organizationId ?? null
            );
        } catch (err) {
            if (err instanceof RpcError) {
                safeSocketSend(
                    socket,
                    JSON.stringify(err.getRpcError(data.id))
                );
                return false;
            }
            throw err;
        }
        return this.relayPolicyAllows(socket, data, user);
    }

    private relayPolicyAllows(
        socket: Sendable | WebSocket.WebSocket,
        data: JsonRpcIncoming,
        user: user_t
    ): boolean {
        try {
            try {
                assertMayRelay(
                    user,
                    {method: data.method, params: data.params},
                    tuning.nodeRed.relayMethods
                );
            } catch (refused) {
                this.recorder.incrementCounter('node_red_relay_refused_total');
                throw refused;
            }
            assertFirmwareMethodAllowed(data.method, data.params);
        } catch (err) {
            if (err instanceof RpcError) {
                auditRelay(user, data.method, data.params, {
                    success: false,
                    errorMessage: 'relay refused'
                });
                safeSocketSend(
                    socket,
                    JSON.stringify(err.getRpcError(data.id))
                );
                return false;
            }
            throw err;
        }
        return true;
    }

    private forwardToDevice(
        socket: Sendable | WebSocket.WebSocket,
        shelly: NonNullable<ReturnType<typeof findDevice>>,
        shellyID: string,
        data: JsonRpcIncoming,
        user: user_t
    ): void {
        const {method, params, src, id} = data;
        shelly.sendRPC(method, params, true).then(
            (resp) => {
                auditRelay(user, method, params, {success: true});
                const result = buildOutgoingJsonRpc(id, src, resp);
                safeSocketSend(socket, JSON.stringify(result));
            },
            (err) => {
                auditRelay(user, method, params, {
                    success: false,
                    errorMessage:
                        err instanceof Error ? err.message : String(err)
                });
                this.logger.error(
                    'Relay RPC failed dst:[%s] method:[%s] err:[%s]',
                    shellyID,
                    method,
                    String(err)
                );
                // If the device layer already threw an `RpcError` (e.g.
                // `DeviceOffline` with a structured `data.details`),
                // forward it unchanged so the caller can dispatch on the
                // original domain code. Only wrap unknown / non-RpcError
                // throws as `DeviceOperationFailed`.
                const rpcError = (
                    err instanceof RpcError
                        ? err
                        : RpcError.DeviceFailed(
                              `relay ${method}`,
                              err,
                              shellyID
                          )
                ).getRpcError(id);
                safeSocketSend(socket, JSON.stringify(rpcError));
            }
        );
    }

    // The connection's own sender, or a fresh one for the HTTP shim; null after answering "authorization unavailable".
    protected async senderFor(
        socket: Sendable | WebSocket.WebSocket,
        data: JsonRpcIncoming,
        user: user_t
    ): Promise<Caller | null> {
        const existingCtx = this.connections.forSocket(
            socket as WebSocket.WebSocket
        );
        // Reuse the connection's sender so V2 effective shape stays loaded.
        // Per-message construction is the HTTP /rpc Sendable shim path only.
        let sender: Caller;
        try {
            if (existingCtx) {
                sender = existingCtx.sender;
            } else {
                sender = await senderFromUser(user, {
                    socket: socket as WebSocket.WebSocket
                });
            }
        } catch (err: any) {
            this.logger.error(
                'senderFromUser failed for method:[%s]: %s',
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
                    error: {
                        message: 'authorization unavailable',
                        code: -32000
                    }
                })
            );
            return null;
        }
        return sender;
    }
}
