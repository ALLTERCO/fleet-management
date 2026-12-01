import * as http from 'node:http';
import * as net from 'node:net';
import {type Duplex, finished, Transform} from 'node:stream';

import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import {isDevMode} from '@platform/config/devMode';
import {deviceGuiConfig} from '@platform/config/services/configDeviceGui.service';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {deviceGuiSessions} from '@platform/redis/services/redisServices.service';
import {markRedisWaiting} from '@platform/redis/services/redisWaitingEntry.service';
import {reportHandledPeerError} from '@platform/shared/services/faultGuard';
import {getLogger} from '@platform/shared/services/logging/logger';
import {AdmissionGate} from '@platform/web/services/ws/webAdmissionGate.service';
import express from 'express';

import {INTEGRATIONS_METRIC} from '../../types/integrationsMetrics.types';
import {deviceGuiTraceId} from '../../utils/integrationsDeviceGuiDiagnostics.util';
import {MAX_REQUEST_BYTES} from '../../utils/integrationsDeviceGuiOrigin.util';
import {
    deviceGuiCookieValue,
    parseDeviceGuiCookie
} from '../../utils/integrationsDeviceGuiSession.util';
import {checkDeviceGuiSocketOrigin} from '../../utils/web/deviceGuiSocketOrigin.utils';
import {
    pipeUpgradeResponse,
    rejectUpgrade,
    requestHeaders,
    responseHeaders,
    upgradeRequest
} from '../../utils/web/integrationsDeviceGuiProxy.util';
import {
    DeviceGuiDiagnostics,
    deviceGuiNetworkOutcome,
    recordDeviceGuiBytes,
    recordDeviceGuiHttpResponse,
    recordDeviceGuiWebSocketCompression
} from './deviceGuiDiagnostics';
import {DeviceGuiSession} from './deviceGuiSession';

import type {
    DeviceGuiOutcome,
    DeviceGuiTarget
} from '../../types/integrationsDeviceGui.types';

const REVALIDATE_MS = 30_000;
interface ActiveGuiSocket {
    sessionId: string;
    deviceId?: number;
    externalId?: string;
    targetIp?: string;
    status?: number;
    error?: unknown;
    startedAt: number;
    closeOutcome: DeviceGuiOutcome;
    browserToDeviceBytes: number;
    deviceToBrowserBytes: number;
    reportedBrowserToDeviceBytes: number;
    reportedDeviceToBrowserBytes: number;
}
const REVOCATION_FEATURE = 'device-gui-revocations';

/** What the device GUI origin offers its takers: the edge router, the HTTP and upgrade proxy, connection close and the revocation subscriber. */
interface DeviceGuiOriginContract {
    readonly router: express.Router;
    buildDeviceGuiRouter(options?: {
        authorize?: DeviceGuiSession['authorizeDeviceGuiSession'];
        port?: number;
    }): express.Router;
    proxyAuthorizedDeviceGuiHttp(
        req: express.Request,
        res: express.Response,
        target: DeviceGuiTarget,
        port?: number,
        proxyPrefix?: string,
        upstreamPath?: string
    ): void;
    isDeviceGuiUpgrade(request: http.IncomingMessage): boolean;
    proxyAuthorizedDeviceGuiUpgrade(input: {
        request: http.IncomingMessage;
        socket: Duplex;
        head: Buffer;
        target: DeviceGuiTarget;
        port?: number;
        revalidate?: () => Promise<boolean>;
    }): void;
    handleDeviceGuiUpgrade(
        request: http.IncomingMessage,
        socket: Duplex,
        head: Buffer,
        authorize?: DeviceGuiSession['authorizeDeviceGuiSession'],
        port?: number
    ): Promise<void>;
    closeDeviceGuiConnections(): void;
    closeDeviceGuiSessionConnections(sessionId: string): void;
    deviceGuiRevocationSubscribed(): boolean;
    startDeviceGuiRevocationSubscriber(retryMs?: number): void;
    stopDeviceGuiRevocationSubscriber(): void;
}

@Injectable()
export class DeviceGuiOrigin implements DeviceGuiOriginContract {
    private readonly activeGuiSockets = new Map<Duplex, ActiveGuiSocket>();

    private readonly guiUpgradeAdmissionGate: AdmissionGate;

    private acceptingGuiUpgrades = true;

    private revocationSubscriberStarted = false;

    private revocationRetry: NodeJS.Timeout | null = null;

    private revocationSubscriberStopped = false;

    private guiTrafficInterval: NodeJS.Timeout | null = null;

    private readonly logger = getLogger('device-gui');

    public readonly router: express.Router;

    public constructor(
        private readonly diagnostics: DeviceGuiDiagnostics,
        private readonly session: DeviceGuiSession,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {
        this.guiUpgradeAdmissionGate = new AdmissionGate(
            {
                label: 'DeviceGuiWebSocket',
                capPerSec: tuning.ws.admissionMaxPerSec
            },
            observabilityRecorder
        );
        this.router = this.buildDeviceGuiRouter();
    }

    private flushGuiSocketBytes(state: ActiveGuiSocket): void {
        const browserDelta =
            state.browserToDeviceBytes - state.reportedBrowserToDeviceBytes;
        const deviceDelta =
            state.deviceToBrowserBytes - state.reportedDeviceToBrowserBytes;
        state.reportedBrowserToDeviceBytes = state.browserToDeviceBytes;
        state.reportedDeviceToBrowserBytes = state.deviceToBrowserBytes;
        recordDeviceGuiBytes({
            transport: 'websocket',
            direction: 'browser_to_device',
            bytes: browserDelta
        });
        recordDeviceGuiBytes({
            transport: 'websocket',
            direction: 'device_to_browser',
            bytes: deviceDelta
        });
    }

    private ensureGuiTrafficInterval(): void {
        if (this.guiTrafficInterval) return;
        this.guiTrafficInterval = setInterval(() => {
            for (const state of this.activeGuiSockets.values()) {
                this.flushGuiSocketBytes(state);
            }
        }, tuning.ws.heartbeatMs);
        this.guiTrafficInterval.unref();
    }

    private trackGuiSocket(socket: Duplex, state: ActiveGuiSocket): void {
        this.activeGuiSockets.set(socket, state);
        this.ensureGuiTrafficInterval();
        this.diagnostics.setDeviceGuiActiveWebSockets(
            this.activeGuiSockets.size
        );
    }

    private setGuiSocketOutcome(
        socket: Duplex,
        outcome: DeviceGuiOutcome
    ): void {
        const state = this.activeGuiSockets.get(socket);
        if (state) state.closeOutcome = outcome;
    }

    private identifyGuiSocket(socket: Duplex, target: DeviceGuiTarget): void {
        const state = this.activeGuiSockets.get(socket);
        if (!state) return;
        state.sessionId = target.session.sessionId;
        state.deviceId = target.deviceId;
        state.externalId = target.externalId;
        state.targetIp = target.ips[0];
    }

    private addGuiSocketBytes(
        socket: Duplex,
        direction: 'browser_to_device' | 'device_to_browser',
        bytes: number
    ): void {
        const state = this.activeGuiSockets.get(socket);
        if (!state) return;
        if (direction === 'browser_to_device') {
            state.browserToDeviceBytes += bytes;
        } else {
            state.deviceToBrowserBytes += bytes;
        }
    }

    private proxyHttpAttempt(input: {
        req: express.Request;
        res: express.Response;
        target: DeviceGuiTarget;
        ipIndex: number;
        port: number;
        proxyPrefix: string;
        upstreamPath: string;
        startedAt: number;
    }): void {
        const deviceIp = input.target.ips[input.ipIndex];
        if (!deviceIp) {
            this.diagnostics.recordDeviceGuiEvent({
                stage: 'http',
                outcome: 'unreachable',
                level: 'warn',
                deviceId: input.target.deviceId,
                externalId: input.target.externalId,
                method: input.req.method,
                path: input.upstreamPath,
                durationMs: performance.now() - input.startedAt
            });
            if (!input.res.headersSent) {
                recordDeviceGuiHttpResponse(502);
                input.res.status(502).send('Device web server is unreachable');
            }
            return;
        }
        let receivedResponse = false;
        let requestTooLarge = false;
        let connected = false;
        let requestBytes = 0;
        let requestBytesRecorded = false;
        const recordRequestBytes = () => {
            if (requestBytesRecorded) return;
            requestBytesRecorded = true;
            recordDeviceGuiBytes({
                transport: 'http',
                direction: 'browser_to_device',
                bytes: requestBytes
            });
        };
        const hasBody =
            Number(input.req.get('content-length') ?? 0) > 0 ||
            input.req.headers['transfer-encoding'] !== undefined;
        const upstream = http.request(
            {
                hostname: deviceIp,
                port: input.port,
                method: input.req.method,
                path: input.upstreamPath,
                headers: requestHeaders(input.req.headers, deviceIp)
            },
            (response) => {
                receivedResponse = true;
                const status = response.statusCode ?? 502;
                recordDeviceGuiHttpResponse(status);
                input.res.status(status);
                responseHeaders(response, input.res, input.proxyPrefix);
                const trace = deviceGuiTraceId(input.target.session.sessionId);
                if (trace) input.res.setHeader('X-FM-Device-GUI-Trace', trace);
                input.res.setHeader(
                    'Server-Timing',
                    `device-gui;dur=${Math.round(performance.now() - input.startedAt)}`
                );
                let responseBytes = 0;
                let responseBytesRecorded = false;
                const recordResponseBytes = () => {
                    if (responseBytesRecorded) return;
                    responseBytesRecorded = true;
                    recordDeviceGuiBytes({
                        transport: 'http',
                        direction: 'device_to_browser',
                        bytes: responseBytes
                    });
                };
                response.on('data', (chunk: Buffer) => {
                    responseBytes += chunk.length;
                });
                response.on('end', () => {
                    recordRequestBytes();
                    recordResponseBytes();
                    this.diagnostics.recordDeviceGuiEvent({
                        stage: 'http',
                        outcome: 'success',
                        level:
                            input.upstreamPath === '/' ||
                            input.upstreamPath.startsWith('/index.')
                                ? 'info'
                                : 'silent',
                        sessionId: input.target.session.sessionId,
                        deviceId: input.target.deviceId,
                        externalId: input.target.externalId,
                        targetIp: deviceIp,
                        method: input.req.method,
                        path: input.upstreamPath,
                        status,
                        durationMs: performance.now() - input.startedAt,
                        browserToDeviceBytes: requestBytes,
                        deviceToBrowserBytes: responseBytes
                    });
                });
                response.on('error', (error) => {
                    recordRequestBytes();
                    recordResponseBytes();
                    this.diagnostics.recordDeviceGuiEvent({
                        stage: 'http',
                        outcome: deviceGuiNetworkOutcome(error),
                        level: 'warn',
                        sessionId: input.target.session.sessionId,
                        deviceId: input.target.deviceId,
                        externalId: input.target.externalId,
                        targetIp: deviceIp,
                        method: input.req.method,
                        path: input.upstreamPath,
                        durationMs: performance.now() - input.startedAt,
                        browserToDeviceBytes: requestBytes,
                        deviceToBrowserBytes: responseBytes,
                        error
                    });
                    if (!input.res.destroyed) input.res.destroy(error);
                });
                response.pipe(input.res);
            }
        );
        const connectTimer = setTimeout(() => {
            upstream.destroy(new Error('Device GUI connection timed out'));
        }, deviceGuiConfig.connectTimeoutMs);
        connectTimer.unref();
        const clearConnectTimer = () => clearTimeout(connectTimer);
        upstream.once('response', clearConnectTimer);
        upstream.once('error', clearConnectTimer);
        upstream.once('socket', (socket) => {
            const startBody = () => {
                clearConnectTimer();
                connected = true;
                upstream.setTimeout(deviceGuiConfig.requestTimeoutMs, () => {
                    upstream.destroy(new Error('Device GUI request timed out'));
                });
                if (!hasBody) {
                    upstream.end();
                    return;
                }
                const limit = new Transform({
                    transform(chunk: Buffer, _encoding, callback) {
                        requestBytes += chunk.length;
                        if (requestBytes > MAX_REQUEST_BYTES) {
                            requestTooLarge = true;
                            callback(
                                new Error('Device GUI request is too large')
                            );
                            return;
                        }
                        callback(null, chunk);
                    },
                    flush(callback) {
                        recordRequestBytes();
                        callback();
                    }
                });
                limit.on('error', (error) => {
                    input.req.unpipe(limit);
                    input.req.resume();
                    upstream.destroy(error);
                });
                input.req.pipe(limit).pipe(upstream);
            };
            if (socket.readyState === 'open') startBody();
            else socket.once('connect', startBody);
        });
        upstream.on('error', (error) => {
            recordRequestBytes();
            if (requestTooLarge && !input.res.headersSent) {
                this.diagnostics.recordDeviceGuiEvent({
                    stage: 'http',
                    outcome: 'request_too_large',
                    level: 'warn',
                    sessionId: input.target.session.sessionId,
                    deviceId: input.target.deviceId,
                    externalId: input.target.externalId,
                    targetIp: deviceIp,
                    method: input.req.method,
                    path: input.upstreamPath,
                    durationMs: performance.now() - input.startedAt,
                    browserToDeviceBytes: requestBytes
                });
                recordDeviceGuiHttpResponse(413);
                input.res.status(413).send('Device GUI request is too large');
                return;
            }
            const canRetry =
                !connected ||
                (!hasBody &&
                    ['GET', 'HEAD', 'OPTIONS'].includes(input.req.method));
            if (!receivedResponse && !input.res.headersSent && canRetry) {
                this.diagnostics.recordDeviceGuiEvent({
                    stage: 'http',
                    outcome: deviceGuiNetworkOutcome(error),
                    level: 'debug',
                    sessionId: input.target.session.sessionId,
                    deviceId: input.target.deviceId,
                    externalId: input.target.externalId,
                    targetIp: deviceIp,
                    method: input.req.method,
                    path: input.upstreamPath,
                    durationMs: performance.now() - input.startedAt,
                    error
                });
                this.proxyHttpAttempt({...input, ipIndex: input.ipIndex + 1});
                return;
            }
            if (!receivedResponse && !input.res.headersSent) {
                this.diagnostics.recordDeviceGuiEvent({
                    stage: 'http',
                    outcome: deviceGuiNetworkOutcome(error),
                    level: 'warn',
                    sessionId: input.target.session.sessionId,
                    deviceId: input.target.deviceId,
                    externalId: input.target.externalId,
                    targetIp: deviceIp,
                    method: input.req.method,
                    path: input.upstreamPath,
                    durationMs: performance.now() - input.startedAt,
                    error
                });
                recordDeviceGuiHttpResponse(502);
                input.res.status(502).send('Device web server is unreachable');
                return;
            }
            if (!input.res.destroyed) input.res.destroy(error);
        });
        input.req.once('aborted', () => {
            recordRequestBytes();
            this.diagnostics.recordDeviceGuiEvent({
                stage: 'http',
                outcome: 'client_aborted',
                level: 'debug',
                sessionId: input.target.session.sessionId,
                deviceId: input.target.deviceId,
                externalId: input.target.externalId,
                targetIp: deviceIp,
                method: input.req.method,
                path: input.upstreamPath,
                durationMs: performance.now() - input.startedAt,
                browserToDeviceBytes: requestBytes
            });
            upstream.destroy();
        });
        input.res.once('close', () => {
            if (!input.res.writableEnded) upstream.destroy();
        });
        upstream.flushHeaders();
    }

    buildDeviceGuiRouter(options?: {
        authorize?: DeviceGuiSession['authorizeDeviceGuiSession'];
        port?: number;
    }): express.Router {
        const router = express.Router();
        const authorize =
            options?.authorize ??
            ((sessionId: string, cookieSecret: string) =>
                this.session.authorizeDeviceGuiSession(
                    sessionId,
                    cookieSecret
                ));
        const requireDeviceGuiSession = async (
            req: express.Request,
            res: express.Response,
            next: express.NextFunction
        ) => {
            const sessionId = String(req.params.sessionId ?? '');
            if (!/^[a-f0-9]{24}$/.test(sessionId)) {
                this.diagnostics.recordDeviceGuiEvent({
                    stage: 'http',
                    outcome: 'invalid_session',
                    level: 'debug',
                    path: req.path
                });
                recordDeviceGuiHttpResponse(404);
                res.status(404).send('Not found');
                return;
            }
            const contentLength = Number(req.get('content-length') ?? 0);
            if (
                !Number.isFinite(contentLength) ||
                contentLength < 0 ||
                contentLength > MAX_REQUEST_BYTES
            ) {
                this.diagnostics.recordDeviceGuiEvent({
                    stage: 'http',
                    outcome: 'request_too_large',
                    level: 'warn',
                    sessionId,
                    method: req.method,
                    path: req.path
                });
                recordDeviceGuiHttpResponse(413);
                res.status(413).send('Device GUI request is too large');
                return;
            }
            const cookie = parseDeviceGuiCookie(
                deviceGuiCookieValue(req.headers.cookie) ?? ''
            );
            const target =
                cookie?.sessionId === sessionId
                    ? await authorize(sessionId, cookie.secret)
                    : null;
            if (!target) {
                this.diagnostics.recordDeviceGuiEvent({
                    stage: 'http',
                    outcome: 'invalid_session',
                    level: 'debug',
                    sessionId,
                    method: req.method,
                    path: req.path
                });
                recordDeviceGuiHttpResponse(403);
                res.status(403).send(
                    'Device GUI session is invalid or expired'
                );
                return;
            }
            res.locals.deviceGuiTarget = target;
            next();
        };
        router.all(
            '/api/device-gui/:sessionId/{*devicePath}',
            requireDeviceGuiSession,
            (req, res) => {
                const sessionId = String(req.params.sessionId);
                const incoming = new URL(req.originalUrl, 'http://localhost');
                const prefix = `/api/device-gui/${sessionId}`;
                const upstreamPath = `${incoming.pathname.slice(prefix.length) || '/'}${incoming.search}`;
                this.proxyAuthorizedDeviceGuiHttp(
                    req,
                    res,
                    res.locals.deviceGuiTarget as DeviceGuiTarget,
                    options?.port ?? 80,
                    `/api/device-gui/${sessionId}/`,
                    upstreamPath
                );
            }
        );
        return router;
    }

    proxyAuthorizedDeviceGuiHttp(
        req: express.Request,
        res: express.Response,
        target: DeviceGuiTarget,
        port = 80,
        proxyPrefix = '',
        upstreamPath = req.url || '/'
    ): void {
        this.proxyHttpAttempt({
            req,
            res,
            target,
            ipIndex: 0,
            port,
            proxyPrefix,
            upstreamPath,
            startedAt: performance.now()
        });
    }

    isDeviceGuiUpgrade(request: http.IncomingMessage): boolean {
        if (!deviceGuiConfig.enabled || !request.url) return false;
        try {
            return new URL(request.url, 'http://localhost').pathname === '/rpc';
        } catch {
            return false;
        }
    }

    private connectUpgrade(input: {
        request: http.IncomingMessage;
        socket: Duplex;
        head: Buffer;
        target: DeviceGuiTarget;
        ipIndex: number;
        port: number;
        startedAt: number;
        lastError?: unknown;
        lastOutcome?: DeviceGuiOutcome;
        revalidate?: () => Promise<boolean>;
    }): void {
        const deviceIp = input.target.ips[input.ipIndex];
        if (!deviceIp) {
            this.setGuiSocketOutcome(
                input.socket,
                input.lastOutcome ?? 'unreachable'
            );
            const state = this.activeGuiSockets.get(input.socket);
            if (state) state.error = input.lastError;
            rejectUpgrade(input.socket, '502 Bad Gateway');
            return;
        }
        let connected = false;
        let revalidate: NodeJS.Timeout | null = null;
        const upstream = net.connect(input.port, deviceIp, () => {
            connected = true;
            this.identifyGuiSocket(input.socket, input.target);
            const socketState = this.activeGuiSockets.get(input.socket);
            if (socketState) socketState.targetIp = deviceIp;
            const request = upgradeRequest(input.request, deviceIp);
            this.addGuiSocketBytes(
                input.socket,
                'browser_to_device',
                Buffer.byteLength(request)
            );
            upstream.write(request);
            if (input.head.length > 0) {
                this.addGuiSocketBytes(
                    input.socket,
                    'browser_to_device',
                    input.head.length
                );
                upstream.write(input.head);
            }
            input.socket.on('data', (data: Buffer) =>
                this.addGuiSocketBytes(
                    input.socket,
                    'browser_to_device',
                    data.length
                )
            );
            input.socket.pipe(upstream);
            pipeUpgradeResponse(
                upstream,
                input.socket,
                (headers) =>
                    this.onUpgradeHandshake(input, upstream, deviceIp, headers),
                (bytes) =>
                    this.addGuiSocketBytes(
                        input.socket,
                        'device_to_browser',
                        bytes
                    )
            );
            if (input.revalidate) {
                revalidate = setInterval(() => {
                    void input.revalidate?.().then(
                        (valid) => {
                            if (!valid) {
                                this.setGuiSocketOutcome(
                                    input.socket,
                                    'revoked'
                                );
                                input.socket.destroy();
                            }
                        },
                        () => {
                            this.setGuiSocketOutcome(
                                input.socket,
                                'internal_error'
                            );
                            input.socket.destroy();
                        }
                    );
                }, REVALIDATE_MS);
                revalidate.unref();
            }
        });
        upstream.setTimeout(deviceGuiConfig.connectTimeoutMs);
        upstream.on('timeout', () => {
            upstream.destroy(new Error('Device GUI connection timed out'));
        });
        upstream.on('error', (error) => {
            if (!connected && !input.socket.destroyed) {
                this.diagnostics.recordDeviceGuiEvent({
                    stage: 'websocket',
                    outcome: deviceGuiNetworkOutcome(error),
                    level: 'debug',
                    sessionId: input.target.session.sessionId,
                    deviceId: input.target.deviceId,
                    externalId: input.target.externalId,
                    targetIp: deviceIp,
                    durationMs: performance.now() - input.startedAt,
                    error
                });
                this.connectUpgrade({
                    ...input,
                    ipIndex: input.ipIndex + 1,
                    lastError: error,
                    lastOutcome: deviceGuiNetworkOutcome(error)
                });
                return;
            }
            const outcome = deviceGuiNetworkOutcome(error);
            this.setGuiSocketOutcome(input.socket, outcome);
            const state = this.activeGuiSockets.get(input.socket);
            if (state) state.error = error;
            if (!input.socket.destroyed) input.socket.destroy();
        });
        finished(input.socket, () => {
            if (revalidate) clearInterval(revalidate);
            if (!upstream.destroyed) upstream.destroy();
        });
    }

    private onUpgradeHandshake(
        input: {
            request: http.IncomingMessage;
            socket: Duplex;
            target: DeviceGuiTarget;
            startedAt: number;
        },
        upstream: net.Socket,
        deviceIp: string,
        headers: string[]
    ): void {
        const trace = deviceGuiTraceId(input.target.session.sessionId);
        if (trace) headers.push(`X-FM-Device-GUI-Trace: ${trace}`);
        const status = Number(
            /^HTTP\/\d(?:\.\d)?\s+(\d{3})/.exec(headers[0] ?? '')?.[1]
        );
        const state = this.activeGuiSockets.get(input.socket);
        if (state) state.status = status;
        if (status !== 101) {
            this.setGuiSocketOutcome(input.socket, 'upgrade_rejected');
            return;
        }
        upstream.setTimeout(0);
        const extensions =
            headers.find((line) =>
                line.toLowerCase().startsWith('sec-websocket-extensions:')
            ) ?? '';
        const compression = extensions
            .toLowerCase()
            .includes('permessage-deflate');
        const offered = String(
            input.request.headers['sec-websocket-extensions'] ?? ''
        )
            .toLowerCase()
            .includes('permessage-deflate');
        recordDeviceGuiWebSocketCompression(offered, compression);
        this.diagnostics.recordDeviceGuiEvent({
            stage: 'websocket',
            outcome: 'success',
            level: 'info',
            sessionId: input.target.session.sessionId,
            deviceId: input.target.deviceId,
            externalId: input.target.externalId,
            targetIp: deviceIp,
            durationMs: performance.now() - input.startedAt
        });
    }

    proxyAuthorizedDeviceGuiUpgrade(input: {
        request: http.IncomingMessage;
        socket: Duplex;
        head: Buffer;
        target: DeviceGuiTarget;
        port?: number;
        revalidate?: () => Promise<boolean>;
    }): void {
        this.connectUpgrade({
            ...input,
            port: input.port ?? 80,
            ipIndex: 0,
            startedAt: performance.now()
        });
    }

    async handleDeviceGuiUpgrade(
        request: http.IncomingMessage,
        socket: Duplex,
        head: Buffer,
        authorize: DeviceGuiSession['authorizeDeviceGuiSession'] = (
            sessionId,
            cookieSecret
        ) => this.session.authorizeDeviceGuiSession(sessionId, cookieSecret),
        port = 80
    ): Promise<void> {
        if (!this.guiUpgradeAdmissionGate.tryAdmit()) {
            this.diagnostics.recordDeviceGuiEvent({
                stage: 'websocket',
                outcome: 'rate_limited',
                level: 'debug'
            });
            rejectUpgrade(socket, '429 Too Many Requests');
            return;
        }
        if (!this.acceptingGuiUpgrades) {
            this.diagnostics.recordDeviceGuiEvent({
                stage: 'websocket',
                outcome: 'revoked',
                level: 'warn'
            });
            rejectUpgrade(socket, '503 Service Unavailable');
            return;
        }
        this.trackGuiSocket(socket, {
            sessionId: '',
            startedAt: performance.now(),
            closeOutcome: 'closed',
            browserToDeviceBytes: 0,
            deviceToBrowserBytes: 0,
            reportedBrowserToDeviceBytes: 0,
            reportedDeviceToBrowserBytes: 0
        });
        finished(socket, () => {
            const state = this.activeGuiSockets.get(socket);
            this.activeGuiSockets.delete(socket);
            if (this.activeGuiSockets.size === 0 && this.guiTrafficInterval) {
                clearInterval(this.guiTrafficInterval);
                this.guiTrafficInterval = null;
            }
            this.diagnostics.setDeviceGuiActiveWebSockets(
                this.activeGuiSockets.size
            );
            if (!state?.sessionId) return;
            this.flushGuiSocketBytes(state);
            this.diagnostics.recordDeviceGuiEvent({
                stage: 'websocket',
                outcome: state.closeOutcome,
                level: state.closeOutcome === 'closed' ? 'info' : 'warn',
                sessionId: state.sessionId,
                deviceId: state.deviceId,
                externalId: state.externalId,
                targetIp: state.targetIp,
                status: state.status,
                durationMs: performance.now() - state.startedAt,
                browserToDeviceBytes: state.browserToDeviceBytes,
                deviceToBrowserBytes: state.deviceToBrowserBytes,
                error: state.error
            });
        });
        socket.on('error', (error) => {
            reportHandledPeerError('device-gui-upgrade', error);
            const outcome = deviceGuiNetworkOutcome(error);
            this.setGuiSocketOutcome(socket, outcome);
            const state = this.activeGuiSockets.get(socket);
            if (state) state.error = error;
            if (!state?.sessionId) {
                this.diagnostics.recordDeviceGuiEvent({
                    stage: 'websocket',
                    outcome,
                    level: 'debug',
                    durationMs: state
                        ? performance.now() - state.startedAt
                        : undefined,
                    error
                });
            }
            if (!socket.destroyed) socket.destroy();
        });
        try {
            if (
                checkDeviceGuiSocketOrigin(
                    request.headers.origin,
                    request.headers.host,
                    isDevMode()
                ) === 'refused'
            ) {
                this.observabilityRecorder.incrementCounter(
                    INTEGRATIONS_METRIC.deviceGuiWsOriginRefusedTotal
                );
                this.diagnostics.recordDeviceGuiEvent({
                    stage: 'websocket',
                    outcome: 'origin_refused',
                    level: 'warn'
                });
                // The dev proxy changes the host, so dev only logs.
                if (!isDevMode()) {
                    this.setGuiSocketOutcome(socket, 'origin_refused');
                    return rejectUpgrade(socket, '403 Forbidden');
                }
            }
            const cookie = parseDeviceGuiCookie(
                deviceGuiCookieValue(request.headers.cookie) ?? ''
            );
            if (!cookie) {
                this.setGuiSocketOutcome(socket, 'invalid_session');
                this.diagnostics.recordDeviceGuiEvent({
                    stage: 'websocket',
                    outcome: 'invalid_session',
                    level: 'debug'
                });
                return rejectUpgrade(socket, '403 Forbidden');
            }
            const target = await authorize(cookie.sessionId, cookie.secret);
            if (!target) {
                this.setGuiSocketOutcome(socket, 'invalid_session');
                this.diagnostics.recordDeviceGuiEvent({
                    stage: 'websocket',
                    outcome: 'invalid_session',
                    level: 'debug',
                    sessionId: cookie.sessionId
                });
                return rejectUpgrade(socket, '403 Forbidden');
            }
            this.identifyGuiSocket(socket, target);
            if (!this.acceptingGuiUpgrades || socket.destroyed) return;
            this.proxyAuthorizedDeviceGuiUpgrade({
                request,
                socket,
                head,
                target,
                port,
                revalidate: async () =>
                    Boolean(await authorize(cookie.sessionId, cookie.secret))
            });
        } catch (error) {
            this.setGuiSocketOutcome(socket, 'internal_error');
            const state = this.activeGuiSockets.get(socket);
            if (state) state.error = error;
            if (!state?.sessionId) {
                this.diagnostics.recordDeviceGuiEvent({
                    stage: 'websocket',
                    outcome: 'internal_error',
                    level: 'error',
                    error
                });
            }
            if (!socket.destroyed) rejectUpgrade(socket, '502 Bad Gateway');
        }
    }

    closeDeviceGuiConnections(): void {
        this.acceptingGuiUpgrades = false;
        for (const [socket, state] of this.activeGuiSockets) {
            state.closeOutcome = 'closed';
            socket.destroy();
        }
    }

    closeDeviceGuiSessionConnections(sessionId: string): void {
        for (const [socket, state] of this.activeGuiSockets) {
            if (state.sessionId !== sessionId) continue;
            state.closeOutcome = 'revoked';
            socket.destroy();
        }
    }

    deviceGuiRevocationSubscribed(): boolean {
        return this.revocationSubscriberStarted;
    }

    private async subscribeRevocations(retryMs: number): Promise<void> {
        this.revocationRetry = null;
        if (
            this.revocationSubscriberStopped ||
            this.revocationSubscriberStarted
        )
            return;
        try {
            await deviceGuiSessions.onRevoked(
                this.closeDeviceGuiSessionConnections.bind(this)
            );
            this.revocationSubscriberStarted = true;
            markRedisWaiting(REVOCATION_FEATURE, false);
        } catch (err) {
            markRedisWaiting(REVOCATION_FEATURE, true);
            this.observabilityRecorder.incrementCounter(
                INTEGRATIONS_METRIC.deviceGuiRevocationSubscribeErrors
            );
            this.logger.error(
                'device GUI revocation subscribe failed, retrying in %dms; sessions replaced on another instance stay open here until it succeeds',
                retryMs,
                {err}
            );
            if (this.revocationSubscriberStopped) return;
            this.revocationRetry = setTimeout(
                () => void this.subscribeRevocations(retryMs),
                retryMs
            );
            this.revocationRetry.unref?.();
        }
    }

    // Serving must not wait on this: Redis at maxmemory refuses SUBSCRIBE, so it retries in the background.
    startDeviceGuiRevocationSubscriber(
        retryMs: number = tuning.redis.subBackoffMaxMs
    ): void {
        if (!deviceGuiConfig.enabled) return;
        this.revocationSubscriberStopped = false;
        if (this.revocationRetry || this.revocationSubscriberStarted) return;
        void this.subscribeRevocations(retryMs);
    }

    stopDeviceGuiRevocationSubscriber(): void {
        this.revocationSubscriberStopped = true;
        if (this.revocationRetry) clearTimeout(this.revocationRetry);
        this.revocationRetry = null;
        markRedisWaiting(REVOCATION_FEATURE, false);
    }
}
