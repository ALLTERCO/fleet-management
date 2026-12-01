import * as http from 'node:http';

import {Injectable} from '@nestjs/common';

import {DEV_MODE, tuning} from '../../../config';
import {reportHandledPeerError} from '../../../shared/services/faultGuard';
import {getLogger} from '../../../shared/services/logging/logger';
import {isNodeRedPath} from '../../utils/webNodeRedPath.util';
import {
    isViteHmrUpgrade,
    ViteDevProxy,
    viteHmrPortFor
} from '../webViteDevProxy.service';
import AbstractWebsocketHandler from './handlers/webAbstractWebsocketHandler.service';
import ClientWebsocketHandler from './handlers/webClientWebsocketHandler.service';

import type {Duplex} from 'node:stream';

/** An upgrade the app handles before the platform's own paths (the device GUI origin). */
export interface ExtraUpgradeHandler {
    matches(request: http.IncomingMessage): boolean;
    handle(
        request: http.IncomingMessage,
        socket: Duplex,
        head: Buffer
    ): Promise<void>;
}

/** Extract bearer token from sec-websocket-protocol or authorization header */
function extractToken(request: http.IncomingMessage): string | undefined {
    // Browser WebSocket API can't set custom headers.
    // Token is sent via sec-websocket-protocol instead.
    const protocol = request.headers['sec-websocket-protocol'];
    if (typeof protocol === 'string' && protocol.length > 0) {
        return protocol;
    }

    // Fallback: standard Authorization header (non-browser clients)
    const authorization = request.headers.authorization;
    if (typeof authorization === 'string') {
        const bearer = authorization.split(' ').at(-1);
        if (bearer && bearer.length > 0) return bearer;
    }

    return undefined;
}

/** The handlers one listening server upgrades its sockets to. */
export interface UpgradeTargets {
    shellyHandler: AbstractWebsocketHandler;
    clientHandler: ClientWebsocketHandler;
    extraUpgradeHandlers: readonly ExtraUpgradeHandler[];
}

/** What WebsocketControllerService offers WebsocketController. */
export interface WebsocketControllerServiceContract
    extends Pick<WebsocketControllerService, 'routeUpgrade'> {}

/** The upgrade routing of every listening server, with the ws-upgrade logger. */
@Injectable()
export class WebsocketControllerService
    implements WebsocketControllerServiceContract
{
    private readonly logger = getLogger('ws-upgrade');

    constructor(private readonly viteDevProxy: ViteDevProxy) {}

    /** Reject WebSocket upgrade with proper HTTP response before handshake completes */
    private rejectUpgrade(
        socket: Duplex,
        status: '401 Unauthorized' | '403 Forbidden'
    ) {
        this.logger.debug('rejecting websocket upgrade: %s', status);
        socket.write(`HTTP/1.1 ${status}\r\n\r\n`);
        socket.destroy();
    }

    /** The path of the upgrade request; a request without a usable url has its socket destroyed. */
    private pathnameOf(
        request: http.IncomingMessage,
        socket: Duplex
    ): string | undefined {
        if (request.url === undefined) {
            this.logger.debug('destroying socket: missing url');
            socket.destroy();
            return undefined;
        }
        try {
            return new URL(request.url, 'http://localhost').pathname;
        } catch {
            socket.destroy();
            return undefined;
        }
    }

    public routeUpgrade(
        targets: UpgradeTargets,
        request: http.IncomingMessage,
        socket: Duplex,
        head: Buffer
    ) {
        const pathname = this.pathnameOf(request, socket);
        if (pathname === undefined) return;

        if (tuning.nodeRed.enabled && isNodeRedPath(pathname)) {
            return;
        }

        // Same place as before: after the Node-RED path, before /shelly.
        for (const extra of targets.extraUpgradeHandlers) {
            if (extra.matches(request)) {
                void extra.handle(request, socket, head);
                return;
            }
        }

        // This controller now owns the socket. A peer reset during the async
        // upgrade handoff emits 'error'; unhandled it would crash. Expected
        // peer behaviour — handle it quietly and destroy the socket.
        socket.on('error', (err) => {
            reportHandledPeerError('ws-upgrade', err);
            if (!socket.destroyed) socket.destroy();
        });

        // /shelly — device WS endpoint. Open by construction: Shelly device
        // firmware has no field for outbound auth headers, so any shared-secret
        // gate here would either lock out the whole fleet or authenticate
        // nothing real. The waiting-room (§WaitingRoom module) admits each
        // device individually before any RPC privilege is granted. Real
        // per-device authentication needs per-device credentials (e.g. unique
        // certificate uploaded at install) — planned as future hardening.
        if (pathname === '/shelly') {
            targets.shellyHandler.handleUpgrade(request, socket, head);
            return;
        }

        this.routeAuthenticated(targets, pathname, request, socket, head);
    }

    private routeAuthenticated(
        targets: UpgradeTargets,
        pathname: string,
        request: http.IncomingMessage,
        socket: Duplex,
        head: Buffer
    ) {
        // Dev: Vite's HMR socket shares '/' with the client WS; tell them
        // apart by subprotocol and forward HMR to the Vite dev server that
        // owns that path. The operator SPA connects under '/admin/', so
        // matching only '/' left its socket to fall through to the
        // authenticated branch below and be rejected.
        if (DEV_MODE && isViteHmrUpgrade(request)) {
            this.viteDevProxy.proxyViteHmrUpgrade(
                request,
                socket,
                head,
                viteHmrPortFor(request)
            );
            return;
        }

        // All other paths require authentication
        const token = extractToken(request);
        this.logger.debug('websocket auth attempt, token present: %s', !!token);

        // Authenticated client WebSocket.
        if (pathname === '/') {
            if (!token) {
                this.rejectUpgrade(socket, '401 Unauthorized');
                return;
            }
            request.headers.token = token;
            targets.clientHandler.handleUpgrade(request, socket, head);
            return;
        }

        this.logger.debug('destroying socket: unknown path %s', pathname);
        socket.destroy();
    }
}

/** What WebsocketController offers its takers. */
export type WebsocketControllerContract = object;

@Injectable()
export default class WebsocketController
    implements WebsocketControllerContract
{
    constructor(
        service: WebsocketControllerService,
        server: http.Server,
        shellyHandler: AbstractWebsocketHandler,
        clientHandler: ClientWebsocketHandler,
        extraUpgradeHandlers: readonly ExtraUpgradeHandler[] = []
    ) {
        const targets = {shellyHandler, clientHandler, extraUpgradeHandlers};
        server.on('upgrade', (request, socket, head) => {
            service.routeUpgrade(targets, request, socket, head);
        });
    }
}
