import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../config';
import * as Observability from '../../../../observability/Observability';
import {getLogger} from '../../../../shared/services/logging/logger';
import {CLOSE_AUTH_FAILED} from '../../../utils/ws/webCloseCodes.util';
import {clientSocketDeflate} from '../../../utils/ws/webPerMessageDeflate.util';
import {resolveClientSourceIp} from '../../webProxyTrust.service';
import {ClientConnections} from '../webClientConnections.service';
import MessageHandlerService from '../webMessageHandler.service';
import {
    allowsClientSocket,
    userFromToken
} from '../webSessionAuthHooks.service';
import AbstractWebsocketHandler, {
    AbstractWebsocketHandlerService,
    type WebSocketExt
} from './webAbstractWebsocketHandler.service';

import type {IncomingMessage} from 'node:http';
import type WebSocket from 'ws';
import type {Caller} from '../../../../rpc/Caller';
import type {user_t} from '../../../../rpc/types';

/** What one client socket carries until its token is checked. */
interface ClientSession {
    user: user_t | undefined;
    queue: WebSocket.RawData[];
}

/** What ClientWebsocketHandler offers its takers. */
export type ClientWebsocketHandlerContract = object;

@Injectable()
export default class ClientWebsocketHandler
    extends AbstractWebsocketHandler
    implements ClientWebsocketHandlerContract
{
    private readonly logger = getLogger('client-ws');
    private messageHandler: MessageHandlerService;
    private readonly connections: ClientConnections;

    constructor(
        handler: MessageHandlerService,
        wsService: AbstractWebsocketHandlerService,
        connections: ClientConnections
    ) {
        super(
            wsService,
            {noServer: true, perMessageDeflate: clientSocketDeflate(tuning.ws)},
            tuning.ws.clientHeartbeatMs
        );
        this.messageHandler = handler;
        this.connections = connections;
    }

    protected override async _handleWebsocket(
        socket: WebSocketExt,
        request: IncomingMessage
    ) {
        const token = request.headers.token
            ? String(request.headers.token)
            : '';
        if (!token) {
            socket.close(CLOSE_AUTH_FAILED, 'Unauthorized');
            return;
        }
        const session: ClientSession = {user: undefined, queue: []};

        // Set up message listener FIRST to capture messages during token validation
        socket.on('message', (data) =>
            this.onClientMessage(socket, session, data)
        );
        await this.authenticate(socket, request, token, session);
    }

    // Queues messages that arrive before the token is checked; later ones go through a fresh-sender check.
    private async onClientMessage(
        socket: WebSocketExt,
        session: ClientSession,
        data: WebSocket.RawData
    ): Promise<void> {
        const {user, queue} = session;
        if (user === undefined) {
            if (queue.length >= tuning.ws.authQueueMax) {
                this.logger.warn(
                    'Auth queue full (%d), dropping message',
                    tuning.ws.authQueueMax
                );
                this.recorder.incrementCounter('ws_auth_queue_drops');
                return;
            }
            queue.push(data);
            return;
        }

        const ctx = this.connections.forSocket(socket);
        if (ctx) {
            let fresh: Caller | null;
            try {
                fresh = await ctx.ensureFreshSender();
            } catch (err) {
                // Same posture as the handshake: an auth-refresh error
                // closes this socket, it must not escape the listener.
                this.logger.error('token refresh failed, closing WS', {err});
                socket.close(CLOSE_AUTH_FAILED, 'Token refresh failed');
                return;
            }
            if (fresh === null) {
                socket.close(CLOSE_AUTH_FAILED, 'Token invalidated');
                return;
            }
        }
        this.recorder.recordWsMessage('client:message');
        this.messageHandler.handleMessageRaw(socket, data, ctx?.user ?? user);
    }

    // Checks the token and its audience; closes the socket and returns null when refused.
    private async admit(
        socket: WebSocketExt,
        request: IncomingMessage,
        token: string
    ) {
        // The token lookup has a rejected-token cache: tokens that recently
        // failed introspection are fast-rejected without hitting Zitadel.
        // This stops stale browser tabs from hammering the introspect endpoint.
        const sourceIp = resolveClientSourceIp(
            request,
            tuning.ws.clientTrustedProxyCidrs
        );
        const newUser = await userFromToken(token, sourceIp);
        if (!newUser) {
            this.logger.error('Cannot get user from token, closing WS (4401)');
            socket.close(CLOSE_AUTH_FAILED, 'Unauthorized');
            return null;
        }
        // An MCP credential belongs on the MCP endpoint, not here. This
        // socket would otherwise hand it the whole RPC surface with none
        // of MCP's governance.
        if (!allowsClientSocket(newUser.credentialAudience)) {
            this.logger.warn(
                'MCP-scoped credential refused on the client WS (%s)',
                newUser.username
            );
            socket.close(CLOSE_AUTH_FAILED, 'MCP credential');
            return null;
        }
        return {newUser, sourceIp};
    }

    private async authenticate(
        socket: WebSocketExt,
        request: IncomingMessage,
        token: string,
        session: ClientSession
    ): Promise<void> {
        try {
            const admitted = await this.admit(socket, request, token);
            if (!admitted) return;
            const {newUser, sourceIp} = admitted;
            Observability.setWsClientCount(this._server.clients.size);
            this.recorder.incrementCounter('ws_connections');
            // Register ctx BEFORE flipping `user` so the message-handler
            // closure can never see a defined user without a matching ctx
            // (otherwise System.Subscribe and other ws-only RPCs race the
            // ctx registration and reject with "telemetry_channel unavailable").
            const ctx = await this.connections.fromAuthenticatedSocket(
                socket,
                newUser,
                sourceIp,
                token
            );
            session.user = newUser;
            // Cleanup runs through the shared lifecycle owner.
            ctx.onClose(() => {
                Observability.setWsClientCount(this._server.clients.size);
                this.recorder.incrementCounter('ws_disconnections');
            });
            // Process any messages that arrived during token validation
            for (const msg of session.queue) {
                this.messageHandler.handleMessageRaw(socket, msg, newUser);
            }
            session.queue.length = 0;
        } catch (error) {
            this.logger.error('Client WS auth error', {err: error});
            socket.close(CLOSE_AUTH_FAILED, 'Unauthorized');
            session.queue.length = 0;
        }
    }
}
