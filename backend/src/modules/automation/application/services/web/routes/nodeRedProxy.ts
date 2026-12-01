import * as http from 'node:http';
import * as https from 'node:https';
import * as net from 'node:net';
import {type Duplex, finished, pipeline} from 'node:stream';
import * as tls from 'node:tls';

import {IdentityAccessWebGuards} from '@modules/identity-access/public/guards/identityAccess.web.guards';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import RpcError from '@platform/rpc/types/RpcError';
import {reportHandledPeerError} from '@platform/shared/services/faultGuard';
import {getLogger} from '@platform/shared/services/logging/logger';
import {
    allowedSessionOrigin,
    isTrustedBrowserRequest
} from '@platform/web/services/webRequestOrigin.service';
import {applyInertContentHeaders} from '@platform/web/utils/webInertContent.util';
import {isNodeRedPath} from '@platform/web/utils/webNodeRedPath.util';
import {isSafeMethod} from '@platform/web/utils/webRequestOrigin.util';
import {isSecureRequest} from '@platform/web/utils/webSecureCookie.util';
import express from 'express';

import {ANONYMOUS_USERNAME} from '../../../../../identity-access/application/utils/user/anonymous';
import {AUTOMATION_METRIC} from '../../../types/automationMetrics.types';
import {permissionMatches} from '../../../utils/automationAccess.util';
import {
    callerOrg,
    cookieMaxAgeMs,
    editorIdentity,
    filterNodeRedUpgradeResponseHeaders,
    hasCallerOrg,
    PROXY_ERRORS,
    parseCookies
} from '../../../utils/automationNodeRedProxy.util';
import {EditorTunnels} from '../../../utils/nodeRed/editorTunnels';
import {mayUseNodeRedEditor} from '../../nodeRed/editorAccess';
import {
    auditEditorDeploy,
    captureRequestBody,
    type DeployBodyCapture,
    isEditorDeployRequest
} from '../../nodeRed/editorDeployAudit';
import {EditorSession} from '../../nodeRed/editorSession';
import {nodeRedUserHeader} from '../../nodeRed/editorUserToken';
import {isNodeRedAdminPath} from '../../nodeRed/nodeRedFlowClient';
import {NodeRedStatusProbe} from '../../nodeRed/nodeRedStatusProbe';
import {OrgLock} from '../../nodeRed/orgLock';

import type {user_t} from '@platform/rpc/types';
import type {
    EditorSessionRefusal,
    OpenedEditorSession
} from '../../../types/automationEditorSession.types';

const LEGACY_NODE_RED_AUTH_COOKIE = 'token';
const NODE_RED_AUTH_COOKIE = 'fm_node_red_session';

export function targetUrl(path: string | undefined): URL {
    const rawPath = path || '/node-red';
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawPath) || rawPath.startsWith('//')) {
        throw new Error('absolute Node-RED proxy URL is not allowed');
    }
    // Reject encoded dots/separators in the path (queries may carry them): they decode upstream past the check.
    const pathPart = rawPath.split('?')[0]!.toLowerCase();
    if (
        pathPart.includes('%2f') ||
        pathPart.includes('%5c') ||
        pathPart.includes('%2e')
    ) {
        throw new Error('Node-RED proxy path encodes a separator or dot');
    }
    const url = new URL(rawPath, tuning.nodeRed.proxyTarget);
    // Reject `..` traversal that escapes the prefix; single chokepoint for the HTTP and WS proxy paths.
    if (
        url.pathname !== '/node-red' &&
        !url.pathname.startsWith('/node-red/')
    ) {
        throw new Error('Node-RED proxy path escaped the /node-red prefix');
    }
    return url;
}

// Permission rule lives in modules/nodeRed/access.ts (RPC enforces it too); re-exported for importers.
export {permissionMatches};

// Fail closed: the upstream relies on this secret to reject requests that bypass FM auth; empty would skip it.
export function requireProxySecret(): string {
    if (proxySecretMissing()) {
        throw new Error('FM_NODE_RED_PROXY_SECRET is required');
    }
    return tuning.nodeRed.proxySecret;
}

/** A required secret that is empty is a server misconfig, not a bad request. */
export function proxySecretMissing(): boolean {
    return !tuning.nodeRed.proxySecret && tuning.nodeRed.proxySecretRequired;
}

type EditorAccessProblem =
    | 'wrongOrganization'
    | 'permissionRequired'
    | 'organizationRequired';

// Only the editor and admin API learn the user; flows must not read the token.
function editorUserHeaders(
    target: URL,
    user: user_t | undefined
): Record<string, string> {
    if (!user || !isNodeRedAdminPath(target.pathname)) return {};
    return nodeRedUserHeader(editorIdentity(user));
}

type NodeRedProxyError = keyof typeof PROXY_ERRORS;

export function sendProxyError(
    res: express.Response,
    kind: NodeRedProxyError
): void {
    if (res.headersSent) return;
    const {status, code, error} = PROXY_ERRORS[kind];
    res.status(status).json({error, code});
}

function applySessionCors(
    req: express.Request,
    res: express.Response
): boolean {
    const origin = req.get('origin');
    if (!origin) return true;

    const allowed = allowedSessionOrigin(req);
    if (!allowed) {
        res.status(403).json({error: 'Node-RED session origin is not allowed'});
        return false;
    }

    res.setHeader('Access-Control-Allow-Origin', allowed);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'POST, DELETE, OPTIONS');
    res.setHeader(
        'Access-Control-Allow-Headers',
        'authorization, content-type'
    );
    res.setHeader('Vary', 'Origin');
    return true;
}

export function nodeRedSessionPreflight(
    req: express.Request,
    res: express.Response
) {
    if (!tuning.nodeRed.enabled) {
        res.status(404).end();
        return;
    }
    if (!applySessionCors(req, res)) return;
    res.status(204).end();
}

type KeepaliveVerdict =
    | {ok: true; user: user_t}
    | {ok: false; error: NodeRedProxyError; revoke: boolean};

const REFUSAL_ERRORS: Record<EditorSessionRefusal, NodeRedProxyError> = {
    expired: 'sessionExpired',
    wrongOrganization: 'wrongOrganization',
    permissionLost: 'permissionRequired'
};

// Flow pages are editor-authored, so sandboxed; the editor keeps its origin and may only be framed by Fleet.
export function applyNodeRedResponseHeaders(
    res: express.Response,
    pathname: string
): void {
    res.removeHeader('content-security-policy');
    res.removeHeader('x-frame-options');
    if (isNodeRedAdminPath(pathname)) {
        res.setHeader('Content-Security-Policy', "frame-ancestors 'self'");
        res.setHeader('X-Content-Type-Options', 'nosniff');
    } else {
        applyInertContentHeaders(res, {frameAncestors: "'self'"});
    }
    res.setHeader('Referrer-Policy', 'no-referrer');
}

export function buildNodeRedUpgradeRequest(
    request: http.IncomingMessage,
    target: URL,
    user: user_t
): string {
    const headers: string[] = [
        `GET ${target.pathname}${target.search} HTTP/1.1`,
        `Host: ${target.host}`,
        'X-FM-Node-RED-Proxy: 1',
        `X-FM-Organization-Id: ${callerOrg(user)}`
    ];
    const secret = requireProxySecret();
    if (secret) headers.push(`X-FM-Node-RED-Proxy-Secret: ${secret}`);
    if (user.username) headers.push(`X-FM-User: ${user.username}`);
    for (const [name, value] of Object.entries(
        editorUserHeaders(target, user)
    )) {
        headers.push(`${name}: ${value}`);
    }

    for (const [key, value] of Object.entries(request.headers)) {
        const lower = key.toLowerCase();
        if (lower === 'host') continue;
        if (lower === 'authorization') continue;
        if (lower === 'cookie') continue;
        if (lower.startsWith('x-fm-')) continue;
        if (Array.isArray(value)) {
            for (const v of value) headers.push(`${key}: ${v}`);
        } else if (value !== undefined) {
            headers.push(`${key}: ${value}`);
        }
    }
    return `${headers.join('\r\n')}\r\n\r\n`;
}

interface AuthorizedUpgrade {
    user: user_t;
    sessionId: string;
}

/** What the proxy forwards: the parsed target and the outgoing headers. */
interface ProxyTarget {
    req: express.Request;
    res: express.Response;
    target: URL;
    headers: http.OutgoingHttpHeaders;
}

/** The deploy audit a proxied editor response settles, when there is one. */
interface ProxyRelay {
    req: express.Request;
    res: express.Response;
    target: URL;
    deployUser: user_t | undefined;
    deployCapture: DeployBodyCapture | undefined;
}

/** What WebRoutes mounts and the web start registers for the Node-RED editor. */
interface NodeRedEditorProxy {
    readonly router: express.Router;
    requireNodeRedPermission(
        req: express.Request,
        res: express.Response,
        next: express.NextFunction
    ): Promise<void>;
    renewNodeRedSession(req: express.Request, res: express.Response): void;
    closeNodeRedSession(req: express.Request, res: express.Response): void;
    authenticateNodeRedRequest(
        req: express.Request,
        res: express.Response,
        next: express.NextFunction
    ): void;
    registerNodeRedUpgradeProxy(server: http.Server): void;
}

/** The Node-RED editor proxy: its router, session routes, guards and websocket upgrade. */
@Injectable()
export class NodeRedProxyRoutes implements NodeRedEditorProxy {
    private static readonly HOP_BY_HOP_HEADERS = new Set([
        'connection',
        'keep-alive',
        'proxy-authenticate',
        'proxy-authorization',
        'te',
        'trailer',
        'transfer-encoding',
        'upgrade'
    ]);

    private readonly logger = getLogger('node-red-proxy');
    public readonly router: express.Router;

    public constructor(
        private readonly editorSession: EditorSession,
        private readonly statusProbe: NodeRedStatusProbe,
        private readonly editorTunnels: EditorTunnels,
        private readonly orgLock: OrgLock,
        private readonly guards: IdentityAccessWebGuards,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {
        const router = express.Router();
        router.options('/session', nodeRedSessionPreflight);
        router.use(this.proxyNodeRedRequest.bind(this));
        this.router = router;
    }

    // Throws when the permission shape cannot be loaded: unknown, not "no".
    private async editorAccessProblem(
        user: user_t | undefined
    ): Promise<EditorAccessProblem | undefined> {
        // Cheap and fail-closed, so it runs before the permission lookup.
        if (!this.orgLock.nodeRedOrgAllows(user?.organizationId))
            return 'wrongOrganization';
        if (!(await mayUseNodeRedEditor(user))) return 'permissionRequired';
        if (!hasCallerOrg(user)) return 'organizationRequired';
        return undefined;
    }

    // Only a definite "no" ends sessions; a check that could not finish does not.
    private async keepaliveVerdict(
        req: express.Request
    ): Promise<KeepaliveVerdict> {
        if (!req.token) {
            return {ok: false, error: 'signInRequired', revoke: false};
        }
        if (req.authFailure === 'unavailable') {
            return {ok: false, error: 'sessionUnavailable', revoke: false};
        }
        if (req.authFailure === 'org_mismatch') {
            return {ok: false, error: 'wrongOrganization', revoke: true};
        }
        const user = req.user;
        if (!user || user.username === ANONYMOUS_USERNAME) {
            return {ok: false, error: 'sessionExpired', revoke: true};
        }
        const problem = await this.editorAccessProblem(user);
        return problem
            ? {ok: false, error: problem, revoke: true}
            : {ok: true, user};
    }

    public async requireNodeRedPermission(
        req: express.Request,
        res: express.Response,
        next: express.NextFunction
    ): Promise<void> {
        if (!tuning.nodeRed.enabled) {
            res.status(404).json({error: 'Node-RED is not enabled'});
            return;
        }
        let problem: EditorAccessProblem | undefined;
        try {
            problem = await this.editorAccessProblem(req.user);
        } catch (error) {
            this.sendPermissionCheckFailure(res, error);
            return;
        }
        if (problem) {
            sendProxyError(res, problem);
            return;
        }
        next();
    }

    /** Only way to open or renew a session; mounted before the proxy so a refused keepalive ends the sessions. */
    public renewNodeRedSession(
        req: express.Request,
        res: express.Response
    ): void {
        if (!tuning.nodeRed.enabled) {
            res.status(404).end();
            return;
        }
        this.renewEditorSession(req, res).catch((error) =>
            this.handleSessionFailure(res, error)
        );
    }

    /** Open on purpose, like the app's own logout: only the server can clear an httpOnly cookie. */
    public closeNodeRedSession(
        req: express.Request,
        res: express.Response
    ): void {
        if (!tuning.nodeRed.enabled) {
            res.status(404).end();
            return;
        }
        if (!applySessionCors(req, res)) return;
        this.endEditorSessions(req).then(
            () => {
                NodeRedProxyRoutes.clearEditorSessionCookie(req, res);
                res.status(204).end();
            },
            (error) => this.handleSessionFailure(res, error)
        );
    }

    /** Bearer callers take the normal login check; a browser brings only the editor session cookie. */
    public authenticateNodeRedRequest(
        req: express.Request,
        res: express.Response,
        next: express.NextFunction
    ): void {
        const sessionId = NodeRedProxyRoutes.editorSessionCookie(req);
        if (req.headers.authorization !== undefined || !sessionId) {
            this.guards.isLoggedIn(req, res, next);
            return;
        }
        if (!isSafeMethod(req.method) && !isTrustedBrowserRequest(req)) {
            sendProxyError(res, 'originNotAllowed');
            return;
        }
        this.useEditorSession({req, res, next}, sessionId).catch((error) =>
            this.handleSessionCheckFailure(res, error)
        );
    }

    /** Opens the upstream socket for an already authorized editor upgrade. */
    public tunnelNodeRedUpgrade(input: {
        request: http.IncomingMessage;
        socket: Duplex;
        head: Buffer;
        user: user_t;
        /** The editor session the socket belongs to; it closes with it. */
        sessionId: string;
    }): void {
        const {request, socket, head, user, sessionId} = input;
        const target = targetUrl(request.url);
        const port = Number(
            target.port || (target.protocol === 'https:' ? 443 : 80)
        );
        const upstream =
            target.protocol === 'https:'
                ? tls.connect(port, target.hostname)
                : net.connect(port, target.hostname);

        upstream.setTimeout(tuning.nodeRed.proxyTimeoutMs);
        upstream.once(
            target.protocol === 'https:' ? 'secureConnect' : 'connect',
            () => {
                upstream.write(
                    buildNodeRedUpgradeRequest(request, target, user)
                );
                if (head.length > 0) upstream.write(head);
                socket.pipe(upstream);
                NodeRedProxyRoutes.pipeFilteredUpgradeResponse(
                    upstream,
                    socket
                );
            }
        );
        this.watchUpgradeTunnel({upstream, socket, user, sessionId});
    }

    // Ends both sides together and tracks the socket under its editor session.
    private watchUpgradeTunnel(tunnel: {
        upstream: net.Socket | tls.TLSSocket;
        socket: Duplex;
        user: user_t;
        sessionId: string;
    }): void {
        const {upstream, socket, user, sessionId} = tunnel;
        upstream.on('timeout', () => {
            upstream.destroy();
            if (!socket.destroyed) socket.destroy();
        });
        upstream.on('error', (error) => {
            this.logger.warn('Node-RED websocket proxy failed', {err: error});
            if (!socket.destroyed)
                NodeRedProxyRoutes.rejectUpgrade(socket, '502 Bad Gateway');
        });
        // Stream lifecycle: a clean FIN raises no 'error'; the raw close listener is ConnectionContext's.
        socket.on('error', () => upstream.destroy());
        const untrack = user.userId
            ? this.editorTunnels.trackEditorTunnel(
                  {userId: user.userId, sessionId},
                  socket
              )
            : () => undefined;
        finished(socket, () => {
            untrack();
            if (!upstream.destroyed) upstream.destroy();
        });
    }

    public registerNodeRedUpgradeProxy(server: http.Server) {
        server.on('upgrade', (request, socket, head) => {
            if (!tuning.nodeRed.enabled || request.url === undefined) return;
            let incoming: URL;
            try {
                incoming = new URL(request.url, 'http://localhost');
            } catch {
                return;
            }
            if (!isNodeRedPath(incoming.pathname)) return;

            // Guard the raw socket before the auth await: a peer reset there would emit an unhandled 'error'.
            socket.on('error', (err) => {
                reportHandledPeerError('nodered-upgrade', err);
                if (!socket.destroyed) socket.destroy();
            });

            if (!isTrustedBrowserRequest(request)) {
                NodeRedProxyRoutes.rejectUpgrade(socket, '403 Forbidden');
                return;
            }

            void (async () => {
                try {
                    const authorized = await this.authorizeUpgrade(request);
                    if (!authorized) {
                        NodeRedProxyRoutes.rejectUpgrade(
                            socket,
                            '403 Forbidden'
                        );
                        return;
                    }

                    this.tunnelNodeRedUpgrade({
                        request,
                        socket,
                        head,
                        ...authorized
                    });
                } catch (err) {
                    this.logger.warn('Node-RED upgrade auth threw', {err});
                    if (!socket.destroyed) socket.destroy();
                }
            })();
        });
    }

    private sendPermissionCheckFailure(
        res: express.Response,
        error: unknown
    ): void {
        const status = error instanceof RpcError ? 503 : 500;
        this.logger.error('Node-RED permission check failed', {err: error});
        res.status(status).json({error: 'Node-RED permission check failed'});
    }

    private async renewEditorSession(
        req: express.Request,
        res: express.Response
    ): Promise<void> {
        if (!applySessionCors(req, res)) return;
        let verdict: KeepaliveVerdict;
        try {
            verdict = await this.keepaliveVerdict(req);
        } catch (error) {
            this.sendPermissionCheckFailure(res, error);
            return;
        }
        if (!verdict.ok) {
            if (verdict.revoke) {
                await this.revokeRefusedKeepalive(req);
                NodeRedProxyRoutes.clearEditorSessionCookie(req, res);
            }
            sendProxyError(res, verdict.error);
            return;
        }
        const problem = await this.editorSessionProblem(req);
        if (problem) {
            sendProxyError(res, problem);
            return;
        }
        const session = await this.editorSession.openEditorSession({
            user: verdict.user,
            presentedId: NodeRedProxyRoutes.editorSessionCookie(req)
        });
        NodeRedProxyRoutes.clearLegacySessionCookies(req, res);
        NodeRedProxyRoutes.setEditorSessionCookie(req, res, session);
        res.status(204).end();
    }

    // Same checks and JSON as the first editor request, so the UI never loads an error body into the iframe.
    private async editorSessionProblem(
        req: express.Request
    ): Promise<NodeRedProxyError | undefined> {
        if (!this.orgLock.nodeRedOrgAllows(req.user?.organizationId))
            return 'wrongOrganization';
        if (proxySecretMissing()) return 'secretMissing';
        const status = await this.statusProbe.readNodeRedStatus();
        return status.reachable ? undefined : 'unavailable';
    }

    // Sign-in gone or right lost: end the user's sessions and sockets, not just this cookie.
    private async revokeRefusedKeepalive(req: express.Request): Promise<void> {
        const sessionId = NodeRedProxyRoutes.editorSessionCookie(req);
        if (sessionId) {
            await this.editorSession.revokeEditorSessionHolder(sessionId);
        }
        const userId = NodeRedProxyRoutes.signedInUserId(req);
        if (userId) {
            await this.editorSession.revokeEditorSessionsForUser(userId);
        }
    }

    // Logout from this browser; a signed-in caller also ends its other sessions.
    private async endEditorSessions(req: express.Request): Promise<void> {
        const sessionId = NodeRedProxyRoutes.editorSessionCookie(req);
        if (sessionId) await this.editorSession.closeEditorSession(sessionId);
        const userId = NodeRedProxyRoutes.signedInUserId(req);
        if (userId) {
            await this.editorSession.revokeEditorSessionsForUser(userId);
        }
    }

    private async useEditorSession(
        route: {
            req: express.Request;
            res: express.Response;
            next: express.NextFunction;
        },
        sessionId: string
    ): Promise<void> {
        const {req, res, next} = route;
        const check = await this.editorSession.checkEditorSession(sessionId);
        if (!check.ok) {
            NodeRedProxyRoutes.clearEditorSessionCookie(req, res);
            sendProxyError(res, REFUSAL_ERRORS[check.refusal]);
            return;
        }
        req.user = check.user;
        next();
    }

    private handleSessionFailure(res: express.Response, error: unknown): void {
        this.logger.error('Node-RED editor session store failed', {err: error});
        sendProxyError(res, 'sessionUnavailable');
    }

    private handleSessionCheckFailure(
        res: express.Response,
        error: unknown
    ): void {
        // Unknown is not "no": a store or policy outage must not read as logout.
        this.logger.error('Node-RED editor session check failed', {err: error});
        sendProxyError(res, 'sessionUnavailable');
    }

    private async authorizeUpgrade(
        request: http.IncomingMessage
    ): Promise<AuthorizedUpgrade | null> {
        const sessionId = parseCookies(request.headers.cookie)[
            NODE_RED_AUTH_COOKIE
        ];
        if (!sessionId) return null;
        try {
            const check =
                await this.editorSession.checkEditorSession(sessionId);
            return check.ok ? {user: check.user, sessionId} : null;
        } catch (error) {
            this.logger.warn('Node-RED websocket auth failed', {err: error});
            return null;
        }
    }

    // The editor proxy: checks the secret and the path, then forwards.
    private proxyNodeRedRequest(req: express.Request, res: express.Response) {
        this.observabilityRecorder.incrementCounter(
            AUTOMATION_METRIC.nodeRedProxyRequests
        );
        if (proxySecretMissing()) {
            sendProxyError(res, 'secretMissing');
            return;
        }
        let target: URL;
        let headers: http.OutgoingHttpHeaders;
        try {
            target = targetUrl(req.originalUrl);
            headers = NodeRedProxyRoutes.proxyHeaders(req);
        } catch {
            sendProxyError(res, 'badPath');
            return;
        }
        this.forwardNodeRedRequest({req, res, target, headers});
    }

    private forwardNodeRedRequest(input: ProxyTarget): void {
        const {req, res, target, headers} = input;
        const transport = target.protocol === 'https:' ? https : http;
        const rawBody = (req as unknown as {rawBody?: Buffer}).rawBody;
        const deployUser = req.user;
        const deployCapture =
            deployUser && isEditorDeployRequest(req.method, target.pathname)
                ? captureRequestBody(req, rawBody)
                : undefined;

        const proxyReq = transport.request(
            {
                protocol: target.protocol,
                hostname: target.hostname,
                port: target.port || (target.protocol === 'https:' ? 443 : 80),
                method: req.method,
                path: `${target.pathname}${target.search}`,
                headers,
                timeout: tuning.nodeRed.proxyTimeoutMs
            },
            (proxyRes) =>
                this.relayNodeRedResponse(
                    {req, res, target, deployUser, deployCapture},
                    proxyRes
                )
        );

        proxyReq.on('timeout', () => {
            proxyReq.destroy(new Error('Node-RED proxy request timed out'));
        });
        proxyReq.on('error', (error) => {
            this.logger.warn('Node-RED proxy failed', {err: error});
            sendProxyError(res, 'unavailable');
        });

        if (Buffer.isBuffer(rawBody)) {
            proxyReq.end(rawBody);
        } else {
            pipeline(req, proxyReq, (err) => {
                if (err)
                    this.logger.warn('Node-RED request stream failed', {err});
            });
        }
    }

    private relayNodeRedResponse(
        relay: ProxyRelay,
        proxyRes: http.IncomingMessage
    ): void {
        const {req, res, target, deployUser, deployCapture} = relay;
        res.status(proxyRes.statusCode ?? 502);
        for (const [key, value] of Object.entries(proxyRes.headers)) {
            const lower = key.toLowerCase();
            if (NodeRedProxyRoutes.HOP_BY_HOP_HEADERS.has(lower)) continue;
            if (lower === 'set-cookie') continue;
            if (value !== undefined) res.setHeader(key, value);
        }
        applyNodeRedResponseHeaders(res, target.pathname);
        if (deployUser && deployCapture) {
            const type = req.headers['node-red-deployment-type'];
            auditEditorDeploy(
                deployUser,
                proxyRes.statusCode ?? 502,
                deployCapture,
                typeof type === 'string' ? type : undefined
            );
        }
        if (res.destroyed) {
            proxyRes.resume();
            return;
        }
        // pipeline, not pipe: an upstream reset or client disconnect errors into the callback instead of unhandled.
        pipeline(proxyRes, res, (err) => {
            if (err) this.logger.warn('Node-RED response stream failed', {err});
        });
    }

    private static proxyHeaders(
        req: express.Request
    ): http.OutgoingHttpHeaders {
        const headers: http.OutgoingHttpHeaders = {};
        for (const [key, value] of Object.entries(req.headers)) {
            const lower = key.toLowerCase();
            if (NodeRedProxyRoutes.HOP_BY_HOP_HEADERS.has(lower)) continue;
            if (lower === 'authorization') continue;
            if (lower === 'cookie') continue;
            if (lower.startsWith('x-fm-')) continue;
            headers[key] = value;
        }

        const target = targetUrl(req.originalUrl);
        headers.host = target.host;
        headers['x-fm-node-red-proxy'] = '1';
        const secret = requireProxySecret();
        if (secret) headers['x-fm-node-red-proxy-secret'] = secret;
        if (req.user?.username) headers['x-fm-user'] = req.user.username;
        headers['x-fm-organization-id'] = callerOrg(req.user);
        return {...headers, ...editorUserHeaders(target, req.user)};
    }

    private static clearLegacySessionCookies(
        req: express.Request,
        res: express.Response
    ): void {
        res.clearCookie(LEGACY_NODE_RED_AUTH_COOKIE, {
            path: '/node-red',
            sameSite: 'strict'
        });
        if (isSecureRequest(req)) {
            res.clearCookie(LEGACY_NODE_RED_AUTH_COOKIE, {
                path: '/node-red',
                sameSite: 'strict',
                secure: true
            });
        }
    }

    private static editorCookieOptions(
        req: express.Request
    ): express.CookieOptions {
        return {
            httpOnly: true,
            secure:
                isSecureRequest(req) ||
                tuning.nodeRed.sessionCookieSameSite === 'none',
            sameSite: tuning.nodeRed.sessionCookieSameSite,
            path: '/node-red'
        };
    }

    private static setEditorSessionCookie(
        req: express.Request,
        res: express.Response,
        session: OpenedEditorSession
    ): void {
        res.cookie(NODE_RED_AUTH_COOKIE, session.sessionId, {
            ...NodeRedProxyRoutes.editorCookieOptions(req),
            maxAge: cookieMaxAgeMs(session)
        });
    }

    private static clearEditorSessionCookie(
        req: express.Request,
        res: express.Response
    ): void {
        res.clearCookie(
            NODE_RED_AUTH_COOKIE,
            NodeRedProxyRoutes.editorCookieOptions(req)
        );
    }

    private static editorSessionCookie(
        req: express.Request
    ): string | undefined {
        const value: unknown = req.cookies?.[NODE_RED_AUTH_COOKIE];
        return typeof value === 'string' && value ? value : undefined;
    }

    private static signedInUserId(req: express.Request): string | undefined {
        if (!req.token || req.user?.username === ANONYMOUS_USERNAME) {
            return undefined;
        }
        return req.user?.userId;
    }

    private static rejectUpgrade(socket: Duplex, status: string) {
        socket.write(`HTTP/1.1 ${status}\r\n\r\n`);
        socket.destroy();
    }

    // The socket lives for hours and idles between heartbeats: the connect timeout must not outlive the handshake.
    private static enterLongLivedMode(
        upstream: net.Socket | tls.TLSSocket,
        socket: Duplex
    ): void {
        upstream.setTimeout(0);
        upstream.setKeepAlive(true, tuning.nodeRed.wsKeepAliveMs);
        if (socket instanceof net.Socket) {
            socket.setTimeout(0);
            socket.setKeepAlive(true, tuning.nodeRed.wsKeepAliveMs);
        }
    }

    private static pipeFilteredUpgradeResponse(
        upstream: net.Socket | tls.TLSSocket,
        socket: Duplex
    ) {
        let buffered = Buffer.alloc(0);
        const onData = (chunk: Buffer) => {
            buffered = Buffer.concat([buffered, chunk]);
            const headerEnd = buffered.indexOf('\r\n\r\n');
            if (headerEnd < 0) {
                if (buffered.length > 64 * 1024) {
                    upstream.destroy(
                        new Error('Node-RED upgrade headers too large')
                    );
                    socket.destroy();
                }
                return;
            }

            upstream.off('data', onData);
            NodeRedProxyRoutes.enterLongLivedMode(upstream, socket);
            const rawHeaders = buffered
                .subarray(0, headerEnd)
                .toString('latin1');
            const body = buffered.subarray(headerEnd + 4);
            socket.write(
                filterNodeRedUpgradeResponseHeaders(rawHeaders),
                'latin1'
            );
            if (body.length > 0) socket.write(body);
            upstream.pipe(socket);
        };

        upstream.on('data', onData);
    }
}
