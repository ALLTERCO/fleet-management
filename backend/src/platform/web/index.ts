import fs from 'node:fs';
import https from 'node:https';
import * as path from 'node:path';

import {Injectable} from '@nestjs/common';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import passport from 'passport';
import {ZitadelIntrospectionStrategy} from 'passport-zitadel';

import {configRc, DEV_MODE, isZitadelConfigured, tuning} from '../config';
import {
    firmwareLibraryPath,
    temporaryFirmwareUploadsPath
} from '../config/firmware';
import * as Observability from '../observability/Observability';
import {
    readClientDeviceUsageSnapshot,
    toClientDeviceUsageApiResponse
} from '../observability/services/clientDeviceUsage';
import {ObservabilityRecorder} from '../observability/services/observabilityRecorder.service';
import {
    WEB_DEFAULT_HTTPS_CRT,
    WEB_DEFAULT_HTTPS_KEY,
    WEB_DEFAULT_PORT,
    WEB_DEFAULT_PORT_SSL
} from '../rpc/component/webConfigValidation';
import * as Commander from '../rpc/services/Commander';
import {
    isSanitizedManifestExportEnabled,
    readSanitizedDeployManifest
} from '../rpc/types/controlPlaneContract';
import {httpStatusFor} from '../rpc/types/errors';
import RpcError from '../rpc/types/RpcError';
import {
    type CategoryLogger,
    getLogger,
    httpAccessLogger
} from '../shared/services/logging/logger';
import {
    getDbWrites,
    getDebugReport,
    getFullHealth,
    getLiveHealth,
    getLogLevels,
    getReadyHealth,
    getStreamsHealth,
    getVersionInfo,
    readAppVersion,
    resetObservability,
    setDbWrites,
    setLogLevel,
    setObservability
} from '../shared/services/systemControls';
import {hstsMiddleware} from './services/webHsts.service';
import {applyHttpServerTimeouts} from './services/webHttpServerTimeouts.service';
import {resolveClientSourceIp} from './services/webProxyTrust.service';
import {
    enforceRateLimit,
    httpRouteLimit
} from './services/webRateLimit.service';
import {
    SpaCsp,
    spaConnectOrigins,
    spaIndexPaths
} from './services/webSpaCsp.service';
import {
    VITE_ADMIN_PORT,
    ViteDevProxy
} from './services/webViteDevProxy.service';
import {
    type RelayHooks,
    setRelayHooks
} from './services/ws/webDeviceRelayCheck.service';
import {
    type SessionAuthHooks,
    setSessionAuthHooks
} from './services/ws/webSessionAuthHooks.service';
import {isNonSpaPath, isReservedBackendPath} from './spaFallback';
import {accessLogOptions} from './utils/webAccessLog.util';
import {applyInertContentHeaders} from './utils/webInertContent.util';
import {paramStr} from './utils/webParams.util';
import {sendFileByName} from './utils/webSendFileByName.util';
import {
    auditLogsPath,
    backgroundsPath,
    emReportsPath,
    profilePicturesPath,
    reportImagesPath
} from './utils/webUploadPaths.util';

import type http from 'node:http';
import type {AuthFailure, Sendable, user_t} from '../rpc/types';
import type {JsonRpcIncoming} from '../rpc/types/types';
import type AbstractWebsocketHandler from './services/ws/handlers/webAbstractWebsocketHandler.service';
import type ClientWebsocketHandler from './services/ws/handlers/webClientWebsocketHandler.service';
import type MessageHandler from './services/ws/webMessageHandler.service';
import type WebsocketController from './services/ws/webWebsocketController.service';
import type {ExtraUpgradeHandler} from './services/ws/webWebsocketController.service';

/** Extra mounts beside the single-page app, given the client folder. */
export type FrontEndMount = (app: express.Express, clientPath: string) => void;

/** Finds the signed-in user for the token and user middleware. */
export interface UserLookup {
    /** The auth token the request carries, or '' when it has none. */
    selectToken(req: express.Request): string;
    /** The user the token belongs to, if any. */
    userFromToken(
        token: string,
        sourceIp?: string
    ): Promise<user_t | undefined>;
    /** The user a request without a valid token runs as. */
    anonymous: user_t;
    /** Why a token lookup failed, from the error it threw. */
    authFailureFor(error: unknown): AuthFailure;
}

/** The auth guards platform routes use; the app passes them at start. */
export interface WebGuards {
    isLoggedIn: express.RequestHandler;
    requiresAdmin: express.RequestHandler;
    requiresPlatformAdmin: express.RequestHandler;
    requiresServerHealth: express.RequestHandler;
    requireObsAuth: express.RequestHandler;
}

/** Builds the upgrade controller of one listening server from the device handler and the extra upgrades. */
export type WebsocketControllerFactory = (
    server: http.Server,
    shellyHandler: AbstractWebsocketHandler,
    extraUpgradeHandlers: readonly ExtraUpgradeHandler[]
) => WebsocketController;

/** What the app plugs into the web server; platform/web imports no module. */
export interface WebHooks {
    /** First middleware, before compression and the single-page app. */
    edge: express.RequestHandler;
    /** Mounts beside the single-page app (registerFrontEnd). */
    frontEnd: FrontEndMount[];
    /** Auth and token middleware, after the cookie parser, before every route. */
    mountAuth(app: express.Express): void;
    /** Module routes, one ordered list, after the platform's static routes. */
    mountRoutes(app: express.Express): void;
    /** RPC over HTTP. */
    rpc: {
        /** Swaps req.user when a scoped token covers the targeted method. */
        tokenAuth: express.RequestHandler;
        /** The user the DEV_MODE sign-in bypass runs as. */
        anonymousUser: user_t;
        /** Runs one RPC call in the caller's context. */
        runForCaller<T>(
            req: express.Request,
            run: () => Promise<T>
        ): Promise<T>;
    };
    /** Introspection options for the OIDC backend config (sign-in). */
    introspectionOptions(cfg: OidcBackendConfig): IntrospectionOptions;
    /** The device connection handler WebsocketController upgrades to. */
    createDeviceHandler(): AbstractWebsocketHandler;
    /** The one message handler the HTTP rpc and the client sockets share (state and counters). */
    messageHandler: MessageHandler;
    /** The client socket handler WebsocketController upgrades to. */
    clientHandler: ClientWebsocketHandler;
    /** Builds the upgrade controller of one listening server. */
    createWebsocketController: WebsocketControllerFactory;
    /** Stats that need the handlers; called before listening. */
    registerStats(): void;
    /** Called for each listening server (upgrade proxies). */
    onServer(server: http.Server): void;
    /** Auth guards for the platform's own routes. */
    guards: WebGuards;
    /** What a device relay asks the app. */
    relay: RelayHooks;
    /** Upgrades the app handles first (device GUI origin), in this order. */
    extraUpgradeHandlers: ExtraUpgradeHandler[];
    /** What a client socket asks about its user. */
    sessionAuth: SessionAuthHooks;
}

/** The OIDC backend config the sign-in strategy is built from. */
export type OidcBackendConfig = NonNullable<typeof configRc.oidc>['backend'];

/** Options for the Zitadel introspection strategy. */
export type IntrospectionOptions = ConstructorParameters<
    typeof ZitadelIntrospectionStrategy
>[0];

// The boot config Web.GetConfig returns.
interface WebServerConfig {
    host: string;
    port: number;
    port_ssl: number;
    https_crt: string;
    https_key: string;
    jwt_token: string;
}

const AUTOMATION_HOOKS_PATH = '/automation-hooks';

function isNodeRedRequest(req: express.Request): boolean {
    return req.path === '/node-red' || req.path.startsWith('/node-red/');
}

// Webhook bodies are forwarded byte for byte, so they are never parsed here.
function isAutomationHookRequest(req: express.Request): boolean {
    return req.path.startsWith(`${AUTOMATION_HOOKS_PATH}/`);
}

function jsonBodyParser() {
    const parser = express.json({
        // rawBody only needed by HMAC-verified webhook callbacks.
        verify: (req, _res, buf) => {
            if (
                req.url?.startsWith('/api/zitadel/actions/') ||
                req.url?.startsWith('/api/notifications/provider-receipts/')
            ) {
                (req as unknown as {rawBody?: Buffer}).rawBody = buf;
            }
        }
    });

    return (
        req: express.Request,
        res: express.Response,
        next: express.NextFunction
    ) => {
        // Node-RED deploys flows as JSON through the reverse proxy. Leave
        // those requests unparsed so large flow bodies stream to Node-RED
        // instead of hitting Express' default JSON body cap.
        if (
            isNodeRedRequest(req) ||
            isAutomationHookRequest(req) ||
            req.path === '/mcp' ||
            req.path.startsWith('/mcp/')
        ) {
            next();
            return;
        }
        parser(req, res, next);
    };
}

// Path-derived access requirement for an upload tree under /uploads. notFoundReason
// short-circuits to 404 (malformed path); orgId asserts tenant binding.
export interface UploadAccess {
    component: 'devices' | 'groups' | 'locations';
    resourceId: string | number;
    orgId?: string;
    notFoundReason?: string;
}

export function extractFloorPlanAccess(req: express.Request): UploadAccess {
    const raw = req.path.split('/').filter(Boolean)[0] ?? '';
    const locationId = Number.parseInt(raw, 10);
    if (!Number.isInteger(locationId) || locationId < 1) {
        return {
            component: 'locations',
            resourceId: 0,
            notFoundReason: 'Floor plan not found'
        };
    }
    return {component: 'locations', resourceId: locationId};
}

// Orchestrator: each helper installs one well-named concern in the chain.
// grafana + node-red are full apps proxied into sandboxed, auth-gated iframes;
// FM's SPA CSP (script-src 'self') would block their inline bootstrap scripts.
// They ship their own security posture, so FM's helmet must not cover them.
export function isProxiedAppPath(path: string): boolean {
    return (
        path === '/grafana' ||
        path.startsWith('/grafana/') ||
        path === '/node-red' ||
        path.startsWith('/node-red/')
    );
}

function registerMiddleware(
    app: express.Express,
    hooks: WebHooks,
    requestCounting: express.RequestHandler
) {
    app.use(requestCounting);
    app.use(httpEgressBytesMiddleware());
    app.set('trust proxy', 1);
    if (DEV_MODE) app.use(cors());
    app.use([
        httpAccessLogger('web', accessLogOptions()),
        jsonBodyParser(),
        cookieParser()
    ]);
    hooks.mountAuth(app);
}

// Public static files that other origins may embed (mail clients show the
// notification images), so the default same-origin resource policy is relaxed.
const CROSS_ORIGIN_STATIC_PREFIXES = ['/images/', '/assets/', '/admin/assets/'];

// One header source for every non-proxied response, SPA pages and static files
// included, so it must sit ahead of the frontend. Built once; no per-request work
// beyond helmet's own header writes.
function mountSecurityHeaders(app: express.Express, scriptHashes: string[]) {
    const helmetMw = helmet(buildHelmetConfig(scriptHashes));
    // Before the proxied-path skip so Node-RED and Grafana answers carry it too.
    app.use(hstsMiddleware(tuning.http.hstsMaxAgeSec));
    app.use((req, res, next) => {
        if (isProxiedAppPath(req.path)) return next();
        helmetMw(req, res, (error?: unknown) => {
            if (
                CROSS_ORIGIN_STATIC_PREFIXES.some((p) => req.path.startsWith(p))
            ) {
                res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
            }
            next(error);
        });
    });
}

// Response wire bytes (post-compression, incl. headers) per response, from the
// socket bytesWritten delta — the HTTP egress. WS upgrades bypass Express
// 'finish' and are not double-counted here.
function httpEgressBytesMiddleware(): express.RequestHandler {
    return (req, res, next) => {
        const startBytes = res.socket?.bytesWritten ?? 0;
        res.on('finish', () => {
            const sock = res.socket;
            if (!sock) return;
            const delta = Math.max(0, sock.bytesWritten - startBytes);
            if (delta > 0) {
                Observability.incrementLabeledCounter(
                    'http_response_bytes_total',
                    {route: httpEgressRouteClass(req.path)},
                    delta
                );
            }
        });
        next();
    };
}

// Bounded route classes for the egress label (avoids per-path cardinality).
function httpEgressRouteClass(p: string): string {
    if (p === '/metrics') return 'metrics';
    if (p === '/health') return 'health';
    if (p.startsWith('/api')) return 'api';
    if (p.startsWith('/assets') || p.startsWith('/ui')) return 'ui';
    return 'other';
}

// Helmet's HSTS stays off: hstsMiddleware is the one source (HTTPS only).
// Per-route overrides (inert content, device-proxy frame-ancestors) still win
// — they set the header AFTER helmet.
export function buildHelmetConfig(
    scriptHashes: string[] = []
): Parameters<typeof helmet>[0] {
    const zitadelOrigin = zitadelOriginOrEmpty(
        configRc.oidc?.backend?.authority
    );
    const zitadelSrc = zitadelOrigin ? [zitadelOrigin] : [];
    return {
        strictTransportSecurity: false,
        // Origin only: map tile servers reject requests without a Referer,
        // and page paths and query strings still never leave this host.
        referrerPolicy: {policy: 'strict-origin-when-cross-origin'},
        contentSecurityPolicy: {
            useDefaults: false,
            directives: {
                'default-src': ["'self'"],
                // Hashes cover the runtime config the entrypoint inlines into index.html.
                'script-src': ["'self'", ...scriptHashes],
                // unsafe-inline for styles: Vue :style → inline style=""
                'style-src': ["'self'", "'unsafe-inline'"],
                'img-src': ["'self'", 'data:', 'blob:', 'https:'],
                'font-src': ["'self'", 'data:'],
                // http: is for the device reachability probe from an http page
                // (an https page cannot reach http anyway); the rest is the map.
                'connect-src': [
                    "'self'",
                    'ws:',
                    'wss:',
                    'http:',
                    ...spaConnectOrigins(tuning.http.uiMapStyleUrl),
                    ...zitadelSrc
                ],
                // MapLibre runs its tile decoding in a blob worker.
                'worker-src': ["'self'", 'blob:'],
                'child-src': ["'self'", 'blob:'],
                'frame-src': ["'self'", ...zitadelSrc],
                'frame-ancestors': ["'self'"],
                'base-uri': ["'self'"],
                'object-src': ["'none'"],
                'form-action': ["'self'", ...zitadelSrc]
            }
        }
    };
}

export function zitadelOriginOrEmpty(authority: string | undefined): string {
    if (!authority) return '';
    try {
        return new URL(authority).origin;
    } catch {
        return '';
    }
}

// Extracts token + resolves user; assigns req.token + req.user for downstream.
export function httpTokenAndUserMiddleware(
    users: UserLookup,
    logger: CategoryLogger
): express.RequestHandler {
    return async (req, _res, next) => {
        const token = users.selectToken(req);
        req.authFailure = undefined;
        if (token.length > 1) {
            req.token = token;
            try {
                // Same proxy trust as the client WebSocket: req.ip trusts one hop from any peer.
                const sourceIp = resolveClientSourceIp(
                    req,
                    tuning.ws.clientTrustedProxyCidrs
                );
                const user = await users.userFromToken(token, sourceIp);
                req.user = user ?? users.anonymous;
                logger.debug(
                    'HTTP auth: user=%s, group=%s, permissions=%j',
                    req.user.username,
                    req.user.group,
                    req.user.permissions
                );
            } catch (error) {
                logger.warn('Failed to get user from token', {err: error});
                req.user = users.anonymous;
                req.authFailure = users.authFailureFor(error);
            }
        } else {
            req.token = '';
            req.user = users.anonymous;
            logger.debug(
                'HTTP auth: no token, using UNAUTHORIZED_USER — %s %s',
                req.method,
                req.path
            );
        }
        next();
    };
}

async function handleWebRpc(
    messageHandler: MessageHandler,
    res: express.Response,
    user: user_t,
    method: string,
    params: any
) {
    if (!enforceWebRpcRateLimit(res, user, method)) return;
    const msg: JsonRpcIncoming = {
        id: 0,
        src: 'FLEET_MANAGER',
        method,
        params
    };
    await messageHandler.handleInternalCommands(webRpcSendable(res), msg, user);
}

// True when the request may proceed; false when a 429 / error envelope was
// already written. Keeps the rate-limit error path out of the orchestrator.
function enforceWebRpcRateLimit(
    res: express.Response,
    user: user_t,
    method: string
): boolean {
    try {
        enforceRateLimit(
            user?.username ?? '',
            method,
            user?.organizationId ?? null
        );
        return true;
    } catch (err) {
        if (err instanceof RpcError) {
            const payload = err.getErrorObject();
            res.status(httpStatusFor(payload.code))
                .json({error: payload})
                .end();
            return false;
        }
        throw err;
    }
}

// Adapts a MessageHandler.send() callback to the response object — maps
// domain errors to HTTP status codes and strips the WS envelope fields
// (src/dst/jsonrpc/id) that are meaningless over HTTP.
function webRpcSendable(res: express.Response): Sendable {
    return {
        send(data) {
            const parsed = JSON.parse(data);
            if (parsed?.error) {
                const status = httpStatusFor(parsed.error.code);
                res.status(status).json({error: parsed.error}).end();
                return;
            }
            res.json(parsed?.result ?? parsed).end();
        }
    };
}

/** RPC methods allowed without authentication in DEV_MODE (local JWT login flow) */
const DEV_MODE_RPC_METHODS = new Set(['User.Authenticate', 'User.Refresh']);

const APP_VERSION: string = readAppVersion();

// Named middleware so the route-inventory picks it up; auth depends on
// the body (DEV_MODE bypass for User.Authenticate/Refresh).
function rpcBodyAuthFor(
    anonymousUser: user_t,
    isLoggedIn: express.RequestHandler
): express.RequestHandler {
    return (req, res, next) => {
        const method = req.body?.method;
        if (
            DEV_MODE &&
            typeof method === 'string' &&
            DEV_MODE_RPC_METHODS.has(method)
        ) {
            if (!req.user) req.user = anonymousUser;
            return next();
        }
        return isLoggedIn(req, res, next);
    };
}

function registerRpcHandlers(
    app: express.Express,
    rpc: WebHooks['rpc'],
    guards: WebGuards,
    messageHandler: MessageHandler
) {
    // Same local name as before: the HTTP inventory generator reads it.
    const {isLoggedIn} = guards;
    const rpcBodyAuth = rpcBodyAuthFor(rpc.anonymousUser, isLoggedIn);
    const pathMethodHandler = (
        req: express.Request,
        res: express.Response,
        next: express.NextFunction
    ) => {
        rpc.runForCaller(req, () =>
            handleWebRpc(
                messageHandler,
                res,
                req.user!,
                paramStr(req.params.method),
                req.body
            )
        ).catch(next);
    };
    const bodyHandler = (
        req: express.Request,
        res: express.Response,
        next: express.NextFunction
    ) => {
        const {method, params} = req.body;
        if (typeof method !== 'string') {
            res.status(400).json(RpcError.InvalidRequest().getRpcError());
            return;
        }
        rpc.runForCaller(req, () =>
            handleWebRpc(messageHandler, res, req.user!, method, params)
        ).catch(next);
    };

    // GET /rpc/:method removed (CR-41): query-string params + cookie auth
    // = CSRF surface against mutating methods. Stub returns 405 with
    // Allow: POST so any caller still on GET gets a clear migration signal
    // instead of Express's silent 404.
    app.get('/rpc/:method', (_req, res) => {
        res.status(405)
            .set('Allow', 'POST')
            .json(
                RpcError.InvalidRequest(
                    'GET /rpc/:method is no longer supported — use POST.'
                ).getRpcError()
            );
    });

    // JSON-RPC HTTP transport. `/rpc` is the canonical mount point.
    // The app's tokenAuth swaps req.user when a Bearer scoped token
    // consumes for the targeted method; runs before the standard gates so
    // isLoggedIn/rpcBodyAuth see the synthetic user.
    app.post('/rpc/:method', rpc.tokenAuth, isLoggedIn, pathMethodHandler);
    app.post('/rpc', rpc.tokenAuth, rpcBodyAuth, bodyHandler);
}

// Catch-all error middleware — RpcError → envelope, generic → 500 no stack.
function registerErrorMiddleware(app: express.Express, logger: CategoryLogger) {
    app.use(
        (
            err: unknown,
            _req: express.Request,
            res: express.Response,
            _next: express.NextFunction
        ) => {
            if (res.headersSent) return;
            if (err instanceof RpcError) {
                const payload = err.getErrorObject();
                res.status(httpStatusFor(payload.code))
                    .json({error: payload})
                    .end();
                return;
            }
            logger.error('Unhandled HTTP error', err);
            res.status(500)
                .json({error: {code: -32000, message: 'Internal error'}})
                .end();
        }
    );
}

// Upload paths live in utils/uploadPaths so they are shared with route modules.
// Firmware's upload folders come from the firmware module; its download
// route answers from the token lookup app registers at boot.

// Public and mixed-auth routes. These are registered after token parsing so
// routes guarded by isLoggedIn/requiresAdmin work correctly.
// The mount holds only images, so every file in it is served as inert content.
export function floorPlanStatic(dir: string): express.RequestHandler {
    return express.static(dir, {
        maxAge: '1d',
        etag: true,
        lastModified: true,
        setHeaders: (res) =>
            applyInertContentHeaders(res, {frameAncestors: "'self'"})
    });
}

/** A guard the app did not pass refuses every request; it never allows. */
function guardsOrRefuse(
    guards: Partial<WebGuards> | undefined,
    logger: CategoryLogger
): WebGuards {
    const refuse =
        (name: string): express.RequestHandler =>
        (_req, res) => {
            logger.error('web guard %s not set, refusing', name);
            res.status(403).json({error: {code: -32000, message: 'Forbidden'}});
        };
    return {
        isLoggedIn: guards?.isLoggedIn ?? refuse('isLoggedIn'),
        requiresAdmin: guards?.requiresAdmin ?? refuse('requiresAdmin'),
        requiresPlatformAdmin:
            guards?.requiresPlatformAdmin ?? refuse('requiresPlatformAdmin'),
        requiresServerHealth:
            guards?.requiresServerHealth ?? refuse('requiresServerHealth'),
        requireObsAuth: guards?.requireObsAuth ?? refuse('requireObsAuth')
    };
}

function registerStaticRoutes(app: express.Express, guards: WebGuards) {
    // Same local names as before: the HTTP inventory generator and
    // test/healthAccess.spec.ts read them in the route text.
    const {requireObsAuth, requiresAdmin, requiresServerHealth} = guards;
    for (const dir of [
        backgroundsPath,
        profilePicturesPath,
        reportImagesPath,
        emReportsPath,
        auditLogsPath,
        temporaryFirmwareUploadsPath,
        firmwareLibraryPath
    ]) {
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, {recursive: true});
    }

    // Public minimal /health for Docker probe; rich payload at /health/full.
    app.get('/health', (_req, res) => {
        res.json({online: true, version: APP_VERSION});
    });

    app.get('/health/live', (_req, res) => {
        res.json(getLiveHealth());
    });

    app.get(
        '/health/ready',
        httpRouteLimit({name: 'health-ready', capacityPerMin: 120}),
        async (_req, res) => {
            const health = await getReadyHealth();
            res.status(health.ready ? 200 : 503).json(health);
        }
    );

    app.get(
        '/version',
        httpRouteLimit({name: 'version', capacityPerMin: 120}),
        (_req, res) => {
            res.json(getVersionInfo());
        }
    );

    if (isSanitizedManifestExportEnabled()) {
        app.get(
            '/api/control-plane/deploy-manifest',
            httpRouteLimit({
                name: 'control-plane-deploy-manifest',
                capacityPerMin: 30
            }),
            requiresAdmin,
            (_req, res) => {
                const payload = readSanitizedDeployManifest();
                res.status(payload.status === 'invalid' ? 500 : 200).json(
                    payload
                );
            }
        );
    }

    if (tuning.controlPlaneContract.deviceUsageApi) {
        app.get(
            '/api/control-plane/device-usage',
            httpRouteLimit({
                name: 'control-plane-device-usage',
                capacityPerMin: 30
            }),
            requiresServerHealth,
            async (_req, res) => {
                const snapshot = await readClientDeviceUsageSnapshot();
                res.json(
                    toClientDeviceUsageApiResponse(
                        snapshot,
                        tuning.controlPlaneContract.environmentId
                    )
                );
            }
        );
    }

    // NOTE: POST /health/observability, POST /health/observability/reset, and
    // POST /health/log-level are registered in registerRouters() with provider support auth.

    // Same audience as the DbWrites.Get and Log.ListLevels RPCs.
    app.get('/health/db-writes', requiresServerHealth, (_req, res) => {
        res.json(getDbWrites());
    });

    app.get('/health/redis', (_req, res) => {
        res.json({redisDisabled: tuning.redis.disabled});
    });

    app.get('/health/log-levels', requiresServerHealth, (_req, res) => {
        res.json(getLogLevels());
    });

    // Prometheus exposition — external scraper interface. Bearer-token gated
    // via FM_OBS_AUTH_TOKEN, or a logged-in session. Metric history for FM's
    // own UI lives at System.Health.GetHistory RPC (no HTTP duplication).
    // Per-client cap protects the rendering path from a misconfigured scraper
    // that hits us every second.
    app.get(
        '/metrics',
        httpRouteLimit({
            name: 'metrics',
            capacityPerMin: tuning.http.rateLimitMetricsPerMin
        }),
        requireObsAuth,
        async (_req, res) => {
            res.set('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
            res.send(await Observability.getPrometheusMetrics());
        }
    );

    // POST /health/log-level is registered in registerRouters() with provider support auth.

    const uploadStaticOpts = {maxAge: '1d', etag: true, lastModified: true};
    // Plugin static assets are limited to <plugin>/public. Never expose
    // backend source, package.json, node_modules, uploads, or config files.
    const pluginsPath = path.resolve(__dirname, '../../../plugins');
    app.use('/plugins/:plugin/public', (req, res, next) => {
        const plugin = req.params.plugin;
        // No '.' anywhere — kills '.', '..', dotfiles in one rule.
        if (!/^[a-zA-Z0-9_-]+$/.test(plugin)) {
            res.status(400).json({error: 'Invalid plugin asset path'});
            return;
        }
        const publicPath = path.resolve(pluginsPath, plugin, 'public');
        if (!publicPath.startsWith(`${pluginsPath}${path.sep}`)) {
            res.status(400).json({error: 'Invalid plugin asset path'});
            return;
        }
        express.static(publicPath, uploadStaticOpts)(req, res, next);
    });
}
function registerRouters(app: express.Express, guards: WebGuards) {
    registerHealthAdminRoutes(app, guards);
    // Wall Display expects a Home Assistant-like auth flow response.
    // Returns a minimal schema so the device proceeds with WS connection.
    app.post(
        '/auth/login_flow',
        httpRouteLimit({
            name: 'login-flow',
            capacityPerMin: tuning.http.rateLimitLoginFlowPerMin
        }),
        (_req, res) => {
            res.json({
                flow_id: 'fleet-manager',
                data_schema: ['username', 'password']
            });
        }
    );
}

function registerHealthAdminRoutes(app: express.Express, guards: WebGuards) {
    const {requiresPlatformAdmin, requiresServerHealth} = guards;
    // Operator-only: the rich payload stays off /health against fingerprinting.
    app.get('/health/full', requiresServerHealth, async (_req, res) => {
        res.json(await getFullHealth());
    });

    // Debug report: raw error text and device ids, operator data like /health/full.
    app.get('/health/debug-report', requiresServerHealth, (_req, res) => {
        res.json(getDebugReport());
    });

    // Per-subsystem state for the Redis Streams + Pub/Sub campaign. Reports
    // what's wired, what's healthy, and what the kill switch is doing.
    app.get('/health/streams', requiresServerHealth, async (_req, res) => {
        try {
            res.json(await getStreamsHealth());
        } catch (err) {
            res.status(500).json({error: String(err)});
        }
    });

    // DB writes toggle — instance-wide; provider support only.
    app.post(
        '/health/db-writes',
        requiresPlatformAdmin,
        express.json(),
        (req, res) => {
            try {
                res.json(setDbWrites(req.body?.disabled));
            } catch (err) {
                res.status(400).json({
                    error: err instanceof Error ? err.message : String(err)
                });
            }
        }
    );

    // No POST /health/redis — Redis adapter is chosen at boot
    // (FM_REDIS_DISABLED); runtime mutability is intentionally not
    // supported. Restart with a different env to switch.

    // Observability level toggle — instance-wide; provider support only.
    app.post(
        '/health/observability',
        requiresPlatformAdmin,
        express.json(),
        (req, res) => {
            try {
                res.json(setObservability(req.body ?? {}));
            } catch (err) {
                res.status(400).json({
                    error: err instanceof Error ? err.message : String(err)
                });
            }
        }
    );

    // Reset observability timings & counters — instance-wide.
    app.post(
        '/health/observability/reset',
        requiresPlatformAdmin,
        (_req, res) => {
            res.json(resetObservability());
        }
    );

    // Runtime log level control — instance-wide.
    app.post(
        '/health/log-level',
        requiresPlatformAdmin,
        express.json(),
        (req, res) => {
            try {
                res.json(
                    setLogLevel({
                        category: req.body?.category,
                        level: req.body?.level
                    })
                );
            } catch (err) {
                res.status(400).json({
                    error: err instanceof Error ? err.message : String(err)
                });
            }
        }
    );
}

function registerZitadelAuth(
    app: express.Express,
    buildIntrospectionOptions: WebHooks['introspectionOptions'],
    logger: CategoryLogger
) {
    if (!isZitadelConfigured()) {
        if (DEV_MODE) {
            logger.info('DEV MODE: Zitadel not configured - local auth only');
        } else {
            logger.error(
                'Zitadel OIDC is not configured - authentication will not work'
            );
        }
        return;
    }

    logger.debug('Configuring Zitadel authentication');
    const introspectionOptions = buildIntrospectionOptions(
        configRc.oidc!.backend
    );
    logger.info(
        'Zitadel introspection auth method: %s',
        introspectionOptions.authorization.type
    );
    passport.use(new ZitadelIntrospectionStrategy(introspectionOptions));
    app.use(passport.initialize());

    if (DEV_MODE) {
        logger.info('DEV MODE: Both Zitadel and local auth are available');
    }
}

function registerFrontEnd(
    app: express.Express,
    frontEndMounts: FrontEndMount[],
    logger: CategoryLogger
) {
    if (DEV_MODE) {
        const viteProxy = new ViteDevProxy();
        // The operator FM SPA, mirroring the /admin/ bundle a runtime-bm image
        // ships. Registered first and mounted on the path, because '/admin' is
        // a reserved backend prefix — the general middleware below would hand
        // it to next() and it would 404 with nothing behind it. Only reachable
        // when a second Vite is up on VITE_ADMIN_PORT; without one the proxy
        // answers 502, which reads better than a bare 404.
        app.use('/admin', (req, res) => {
            // Vite is based at '/admin/' and does not answer the un-slashed
            // form. A static server would redirect; in dev we have to.
            if (req.originalUrl === '/admin') {
                res.redirect(302, '/admin/');
                return;
            }
            viteProxy.viteDevHttpProxy(req, res, VITE_ADMIN_PORT);
        });

        // Dev: serve the UI live from the Vite dev server (HMR). Backend API
        // paths fall through to their own routes; everything else goes to Vite.
        app.use((req, res, next) => {
            if (isReservedBackendPath(req.path)) return next();
            viteProxy.viteDevHttpProxy(req, res);
        });
        logger.info('frontend served via Vite dev proxy (HMR)');
        return;
    }
    if (configRc.components?.web?.relativeClientPath) {
        const clientPath = path.join(
            __dirname,
            configRc.components.web.relativeClientPath
        );

        const indexPath = path.join(clientPath, 'index.html');

        for (const mount of frontEndMounts) mount(app, clientPath);

        // Operator FM SPA at /admin/ — present only in dual-bundle runtime-bm
        // images. Same Express, same backend, same Postgres; just a second
        // frontend bundle so end-customers see the template on / and the
        // installer/admin can reach the real FM SPA (Waiting Room, device
        // approval, accounts) at /admin/ in a new tab.
        //
        // Must register BEFORE the / static + SPA-fallback so /admin/*
        // requests don't fall through to the template index.html.
        const adminClientPath = path.join(clientPath, '..', 'dist-admin');
        const adminIndexPath = path.join(adminClientPath, 'index.html');
        const hasAdminBundle = fs.existsSync(adminClientPath);
        if (hasAdminBundle) {
            app.use(
                '/admin/assets',
                express.static(path.join(adminClientPath, 'assets'), {
                    maxAge: '1y',
                    immutable: true,
                    etag: false
                })
            );
            app.use('/admin', express.static(adminClientPath));
            logger.info('admin frontend static path %s', adminClientPath);

            // SPA fallback scoped to /admin/* — must come BEFORE the global
            // /*splat below or that one wins and serves the template.
            app.get('/admin/*splat', (req, res, next) => {
                if (/\.\w+$/.test(req.path)) {
                    return next();
                }
                if (fs.existsSync(adminIndexPath)) {
                    sendFileByName(res, adminIndexPath);
                } else {
                    next();
                }
            });
        }

        // Vite hashed assets (js/css) — immutable, cache forever
        app.use(
            '/assets',
            express.static(path.join(clientPath, 'assets'), {
                maxAge: '1y',
                immutable: true,
                etag: false
            })
        );
        // Unknown device models 200-fallback to generic logo (no 404 log spam).
        const genericLogoPath = path.join(
            clientPath,
            'images/branding/shelly_logo_black.jpg'
        );
        app.use(
            '/images/devices',
            express.static(path.join(clientPath, 'images/devices'), {
                maxAge: '1d',
                etag: true,
                lastModified: true
            }),
            (req, res, next) => {
                if (!/\.(png|jpg|jpeg|gif|svg|webp)$/i.test(req.path)) {
                    return next();
                }
                res.setHeader('Cache-Control', 'public, max-age=86400');
                res.setHeader('X-Image-Fallback', '1');
                sendFileByName(res, genericLogoPath);
            }
        );
        // Branding + predefined images — misses are real bugs, no fallback.
        app.use(
            '/images',
            express.static(path.join(clientPath, 'images'), {
                maxAge: '1d',
                etag: true,
                lastModified: true
            })
        );
        // index.html + sw.js + manifest: never heuristic-cached. /assets
        // is already immutable above.
        app.use(
            '/',
            express.static(clientPath, {
                setHeaders: (res, filePath) => {
                    if (
                        filePath.endsWith('.html') ||
                        filePath.endsWith('sw.js') ||
                        filePath.endsWith('.webmanifest')
                    ) {
                        res.setHeader('Cache-Control', 'no-cache');
                    }
                }
            })
        );
        logger.info('frontend static path %s', clientPath);

        // SPA fallback - serve index.html for all unmatched routes
        // This must be registered after all other routes
        app.get('/*splat', (req, res, next) => {
            // API / system / static paths must never get the SPA template.
            if (isNonSpaPath(req.path)) {
                return next();
            }

            if (fs.existsSync(indexPath)) {
                res.setHeader('Cache-Control', 'no-cache');
                sendFileByName(res, indexPath);
            } else {
                next();
            }
        });
    }
}

// Headers go first so the SPA pages carry them. The Vite dev server needs
// inline and eval scripts, so dev keeps headers on the API only.
export function registerFrontEndWithHeaders(
    app: express.Express,
    logger: CategoryLogger,
    frontEndMounts: FrontEndMount[] = []
) {
    if (!DEV_MODE) mountSecurityHeaders(app, spaScriptHashes(logger));
    registerFrontEnd(app, frontEndMounts, logger);
    if (DEV_MODE) mountSecurityHeaders(app, []);
}

function spaScriptHashes(logger: CategoryLogger): string[] {
    const relativeClientPath = configRc.components?.web?.relativeClientPath;
    if (!relativeClientPath) return [];
    const hashes = new SpaCsp().readSpaScriptHashes(
        spaIndexPaths(path.join(__dirname, relativeClientPath))
    );
    if (hashes.length === 0) {
        logger.error(
            'no inline script hash found in the SPA pages; the runtime config script will be blocked by the CSP'
        );
    }
    logger.info('SPA inline script hashes in CSP: %d', hashes.length);
    return hashes;
}

// Fatal-exit on startup port-bind failure so nodemon / docker restart cleanly
// instead of leaving a half-booted zombie holding other ports.
function attachFatalBindErrorHandler(
    srv: http.Server | https.Server,
    port: number,
    logger: CategoryLogger
): void {
    srv.on('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'EADDRINUSE' || err.code === 'EACCES') {
            logger.fatal(
                'web server bind failed on port %d: %s',
                port,
                err.message
            );
            process.exit(1);
        }
    });
}

/** What the app asks of the web server; WebServer implements it. */
export interface WebServerPort {
    start(hooks: WebHooks): Promise<void>;
    stop(timeoutMs?: number): Promise<void>;
    getHttpStats(): {
        requestCounts: Map<string, number>;
        statusCounts: Map<number, number>;
        activeRequests: number;
    };
}

/** The HTTP and HTTPS servers, their websocket handlers and the request counters Prometheus reads. */
@Injectable()
export class WebServer implements WebServerPort {
    private readonly logger = getLogger('web');
    // HTTP request tracking for Prometheus
    private readonly httpRequestCounts = new Map<string, number>();
    private readonly httpStatusCounts = new Map<number, number>();
    private httpActiveRequests = 0;
    private httpServer: http.Server | undefined;
    private httpsServer: https.Server | undefined;
    private listenPort = -1;
    // Tracked for graceful shutdown — closing these releases bound ports
    // so SIGTERM doesn't leak listeners.
    private wsHandlers: AbstractWebsocketHandler[] = [];

    constructor(
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    public getHttpStats() {
        return {
            requestCounts: this.httpRequestCounts,
            statusCounts: this.httpStatusCounts,
            activeRequests: this.httpActiveRequests
        };
    }

    // Counts requests + status codes for Prometheus into this server's maps.
    private httpRequestCountingMiddleware(): express.RequestHandler {
        return (req, res, next) => {
            this.httpActiveRequests++;
            const route = req.path.split('/').slice(0, 3).join('/') || '/';
            if (
                this.httpRequestCounts.has(route) ||
                this.httpRequestCounts.size < 500
            ) {
                this.httpRequestCounts.set(
                    route,
                    (this.httpRequestCounts.get(route) ?? 0) + 1
                );
            }
            res.on('finish', () => {
                this.httpActiveRequests--;
                const bucket = Math.floor(res.statusCode / 100) * 100; // 200/300/400/500
                this.httpStatusCounts.set(
                    bucket,
                    (this.httpStatusCounts.get(bucket) ?? 0) + 1
                );
            });
            next();
        };
    }

    public async stop(timeoutMs = 10_000): Promise<void> {
        const closes: Promise<void>[] = [];
        const closeServer = (srv: http.Server | https.Server | undefined) => {
            if (!srv) return;
            closes.push(
                new Promise((resolve) => {
                    const forceKill = setTimeout(() => {
                        // close() hasn't returned within timeoutMs — force-drop
                        // every live connection so the port releases and close()
                        // can complete. Node 18.2+.
                        if (typeof srv.closeAllConnections === 'function') {
                            srv.closeAllConnections();
                        }
                        resolve();
                    }, timeoutMs);
                    srv.close(() => {
                        clearTimeout(forceKill);
                        resolve();
                    });
                })
            );
        };
        closeServer(this.httpServer);
        closeServer(this.httpsServer);
        await Promise.all(closes);
        this.httpServer = undefined;
        this.httpsServer = undefined;

        // Release ws.Server listening sockets that http close alone leaves
        // bound. Best-effort.
        await Promise.all(
            this.wsHandlers.map((h) =>
                h.close().catch((err) => {
                    this.logger.warn('ws handler close failed', {err});
                })
            )
        );
        this.wsHandlers = [];
    }

    /** Starts the servers on its own express app; used where no Nest HTTP server exists (the web specs). */
    public async start(hooks: WebHooks) {
        const app = express();
        const config = await this.mount(app, hooks);
        const {deviceHandler} = this.registerHandlers(hooks);

        // start unsecure
        if (config.port > -1) {
            this.httpServer = app.listen(config.port, () => {
                this.logger.info('web started on port:[%i]', config.port);
            });
            this.prepareServer(
                this.httpServer,
                config.port,
                hooks,
                deviceHandler
            );
        }
        this.startSecure(app, config, hooks, deviceHandler);
        this.logNodeRed();
    }

    /**
     * Mounts the request chain on Nest's express app and prepares Nest's http
     * server for the websocket upgrades; the caller listens on `httpPort`.
     * The https server, when configured, is bound here.
     */
    public async attach(
        hooks: WebHooks,
        host: {app: express.Express; server: http.Server}
    ): Promise<void> {
        const config = await this.mount(host.app, hooks);
        const {deviceHandler} = this.registerHandlers(hooks);
        this.listenPort = config.port;
        if (config.port > -1) {
            this.httpServer = host.server;
            host.server.once('listening', () => {
                this.logger.info('web started on port:[%i]', config.port);
            });
            this.prepareServer(host.server, config.port, hooks, deviceHandler);
        }
        this.startSecure(host.app, config, hooks, deviceHandler);
        this.logNodeRed();
    }

    /** The http port `attach` read from the web config; -1 when http is off or before `attach`. */
    public get httpPort(): number {
        return this.listenPort;
    }

    private async mount(
        app: express.Express,
        hooks: WebHooks
    ): Promise<WebServerConfig> {
        setRelayHooks(hooks.relay);
        setSessionAuthHooks(hooks.sessionAuth);
        const guards = guardsOrRefuse(hooks.guards, this.logger);

        // Edge paths (the app's first middleware) are handled before the SPA.
        app.use(hooks.edge);

        // First middleware so it wraps every response, including static assets.
        if (tuning.http.compressionEnabled) {
            app.use(
                compression({
                    threshold: tuning.http.compressionMinBytes,
                    level: tuning.http.compressionLevel
                })
            );
        }

        // Frontend assets can stay ahead of auth/token parsing.
        registerFrontEndWithHeaders(app, this.logger, hooks.frontEnd);

        registerMiddleware(app, hooks, this.httpRequestCountingMiddleware());
        registerStaticRoutes(app, guards);
        hooks.mountRoutes(app);
        registerRouters(app, guards);
        registerRpcHandlers(app, hooks.rpc, guards, hooks.messageHandler);
        registerZitadelAuth(app, hooks.introspectionOptions, this.logger);
        registerErrorMiddleware(app, this.logger);

        // Web.GetConfig fallback keeps /health reachable when boot RPC fails.
        try {
            return await Commander.execInternal('Web.GetConfig');
        } catch (err) {
            this.logger.error('Web.GetConfig execInternal failed during boot', {
                err
            });
            return {
                host: '',
                port: WEB_DEFAULT_PORT,
                port_ssl: WEB_DEFAULT_PORT_SSL,
                https_crt: WEB_DEFAULT_HTTPS_CRT,
                https_key: WEB_DEFAULT_HTTPS_KEY,
                jwt_token: ''
            };
        }
    }

    // register web controllers — the app hands over one MessageHandler so the
    // HTTP (`handleWebRpc`) and WS (`ClientWebsocketHandler`) paths share
    // state and counters.
    private registerHandlers(hooks: WebHooks): {
        deviceHandler: AbstractWebsocketHandler;
    } {
        const deviceHandler = hooks.createDeviceHandler();
        const {clientHandler} = hooks;
        this.wsHandlers = [deviceHandler, clientHandler];

        hooks.registerStats();
        this.observabilityRecorder.registerHttpStats(() => this.getHttpStats());
        return {deviceHandler};
    }

    /** What every listening server gets: the bind-error exit, the upgrade proxies, the timeouts and the socket upgrade controller. */
    private prepareServer(
        server: http.Server | https.Server,
        port: number,
        hooks: WebHooks,
        deviceHandler: AbstractWebsocketHandler
    ): void {
        attachFatalBindErrorHandler(server, port, this.logger);
        hooks.onServer(server);

        applyHttpServerTimeouts(server);

        hooks.createWebsocketController(
            server,
            deviceHandler,
            hooks.extraUpgradeHandlers
        );
    }

    // start secure
    private startSecure(
        app: express.Express,
        config: WebServerConfig,
        hooks: WebHooks,
        deviceHandler: AbstractWebsocketHandler
    ): void {
        if (config.port_ssl <= -1) return;
        const httpsOptions = {
            key: config.https_key,
            cert: config.https_crt
        };
        this.httpsServer = https
            .createServer(httpsOptions, app)
            .listen(config.port_ssl, () => {
                this.logger.info(
                    'secure web started on port:[%i]',
                    config.port_ssl
                );
            });
        this.prepareServer(
            this.httpsServer,
            config.port_ssl,
            hooks,
            deviceHandler
        );
    }

    private logNodeRed(): void {
        if (tuning.nodeRed.enabled) {
            this.logger.info(
                'Node-RED standalone proxy enabled: %s',
                tuning.nodeRed.proxyTarget
            );
        } else {
            this.logger.info(
                'Node-RED disabled; to start it, deploy with --with nodered (private deploy.sh) or --nodered (public deploy-public.sh)'
            );
        }
    }
}
