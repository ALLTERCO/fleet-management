// MCP over HTTP: POST one JSON-RPC message per request, GET an SSE stream; two eras, one core

import {randomUUID} from 'node:crypto';

import {logMcpTool} from '@modules/audit/public/audit.bridge';
import {IdentityAccessFacade} from '@modules/identity-access/public/facade/identityAccess.facade';
import {Injectable, Optional} from '@nestjs/common';
import {tuning} from '@platform/config';
import {fmPublicBaseUrl} from '@platform/config/services/configZitadel.service';
import {
    type McpSpan,
    startMcpSpan
} from '@platform/observability/Observability';
import {mcpEventStreams} from '@platform/redis/services/redisServices.service';
import {getLogger} from '@platform/shared/services/logging/logger';
import {httpRouteLimit} from '@platform/web/services/webRateLimit.service';
import express from 'express';

import {McpError} from '../../../types/aiAssistantMcp.error';
import {
    protocolEraOf,
    requestIdOf,
    STREAMABLE_HTTP_PROTOCOL_VERSIONS
} from '../../../utils/aiAssistantFleetDocsMcp.util';
import {
    errorResponse,
    readRequestProtocol
} from '../../../utils/aiAssistantFleetDocsMcpAi3.util';
import {
    approvalCallOf,
    callerFor,
    callFailed,
    clientDeclaredElicitation,
    describe,
    effectiveMcpRole,
    mcpCredentialIdentity,
    mcpOriginAllowed,
    namesStatelessRevision,
    redisEventId,
    replyErrorType,
    replyStatus,
    resourceUpdated,
    resourceUriFromPayload,
    tokenExpiresAtMs,
    transportEventId
} from '../../../utils/aiAssistantMcp.util';
import {readTraceContext} from '../../../utils/aiAssistantMcpCorrelation.util';
import {readElicitationAnswer} from '../../../utils/aiAssistantMcpElicit.util';
import {isMcpEventUri} from '../../../utils/aiAssistantMcpEventResources.util';
import {attributedMcpClient} from '../../../utils/aiAssistantMcpGovernance.util';
import {
    declaresFormElicitation,
    META_SUBSCRIPTION_ID
} from '../../../utils/aiAssistantMcpProtocolEra.util';
import {
    assertMirroredHeaders,
    unsupportedProtocolVersion
} from '../../../utils/aiAssistantMcpProtocolEraAi2.util';
import {
    isCancellation,
    streamUnavailable,
    untilCancelled
} from '../../../utils/aiAssistantMcpRoutes.util';
import {LISTEN_END_ERRORS} from '../../../utils/aiAssistantMcpRoutes2.util';
import {AgentOperate} from '../../ai/agentOperate';
import {createEventJournal} from '../../ai/aiAssistantEventJournalStore.service';
import {MCP_EVENT_STREAM_LIMITS} from '../../ai/aiAssistantMcpEventStreams.service';
import {classifyMcpMessage, FleetDocsMcp} from '../../ai/fleetDocsMcp';
import {LiveRpcExecutor} from '../../ai/liveRpcExecutor';
import {McpCorrelation} from '../../ai/mcpCorrelation';
import {buildElicitationRequest} from '../../ai/mcpElicit';
import {followEventSubscriptions} from '../../ai/mcpEventFollow';
import {
    createMcpEventResources,
    parseMcpEventUri
} from '../../ai/mcpEventResources';
import {
    clientAllowed,
    consumeRateBudget,
    mcpIssuedCredentialLevel
} from '../../ai/mcpGovernance';
import {
    approvalElicitor,
    McpInputRequests,
    retryCarriesIssuedState
} from '../../ai/mcpInputRequests';
import {McpMetrics, recordMcpDenial} from '../../ai/mcpMetrics';
import {McpSessions} from '../../ai/mcpSessions';
import {TASK_METHODS} from '../../ai/mcpTasks';
import {McpTenantPolicy} from '../../ai/mcpTenantPolicy';
import {
    canExecuteOperation,
    findOperationRecoveryJob,
    finishOperationExecution,
    getOperation,
    getOperationRecovery,
    linkOperationRecoveryJob,
    recordDefinitiveOperationFailure,
    recordOperationOutcomeUnknown,
    recordOperationSuccess,
    registerOperationRecovery,
    reserveOperation,
    startOperation
} from '../../ai/operationStore';
import {mcpProtectedResource} from './mcpResourceMetadata';

import type {McpStreamPrincipal} from '@platform/redis/ports';
import type {user_t} from '@platform/rpc/types';
import type {OperateElicit} from '../../../types/aiAssistantAgentOperate.types';
import type {
    McpMessage,
    McpMessageKind
} from '../../../types/aiAssistantFleetDocsMcp.types';
import type {TraceContext} from '../../../types/aiAssistantMcpCorrelation.types';
import type {EventReader} from '../../../types/aiAssistantMcpEventFollow.types';
import type {McpEventResourcePort} from '../../../types/aiAssistantMcpEventResources.types';
import type {McpLevel} from '../../../types/aiAssistantMcpGovernance.types';
import type {RequestProtocol} from '../../../types/aiAssistantMcpProtocolEra.types';
import type {
    ElicitationOwner,
    TrackedCall
} from '../../../types/aiAssistantMcpSessions.types';

type EventResourceFactory = (
    caller: Parameters<typeof createMcpEventResources>[0],
    authorizedRead: Parameters<typeof createMcpEventResources>[1]
) => ReturnType<typeof createMcpEventResources>;
type RpcRun = LiveRpcExecutor['runRpcAsUser'];

// Only a credential issued for this server may use it; the owner's role is no audience
export function mcpPrincipalAllowed(user: user_t | undefined): boolean {
    return mcpIssuedCredentialLevel(user) !== null;
}

const BEARER_HEADER = /^Bearer\s+\S+$/i;

/** The WWW-Authenticate value for /mcp, with an error only when one applies. */
function mcpBearerChallenge(errorDescription?: string): string {
    const resource = mcpProtectedResource();
    const parts = errorDescription
        ? ['error="invalid_token"', `error_description="${errorDescription}"`]
        : [];
    if (resource) {
        parts.push(
            `resource_metadata="${resource.metadataUrl}"`,
            `scope="${resource.scopes.join(' ')}"`
        );
    }
    return parts.length > 0 ? `Bearer ${parts.join(', ')}` : 'Bearer';
}

function challengeForToken(res: express.Response): void {
    res.setHeader('WWW-Authenticate', mcpBearerChallenge());
    res.status(401).json(
        errorResponse(
            undefined,
            new McpError(
                'not_authenticated',
                'Sign in to use this MCP server',
                {
                    retryable: false
                }
            )
        )
    );
}

export function requireMcpAccess(
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
) {
    if (!mcpPrincipalAllowed(req.user)) {
        // Audits non-MCP credentials probing /mcp; after the rate limiter so floods cannot evict audit
        logMcpTool({
            username: req.user?.username,
            organizationId: req.user?.organizationId ?? null,
            credentialId: mcpCredentialIdentity(req.user, req.token),
            tool: 'mcp_access',
            success: false,
            errorMessage: 'credential is not issued for MCP'
        });
        refuseNonMcpCredential(res);
        return;
    }
    next();
}

// A token for another audience is invalid: 401 with invalid_token challenge (RFC 6750 3.1)
function refuseNonMcpCredential(res: express.Response): void {
    res.setHeader(
        'WWW-Authenticate',
        mcpBearerChallenge('The credential is not issued for this MCP server')
    );
    res.status(401).json(
        errorResponse(
            undefined,
            new McpError(
                'not_authenticated',
                'Use a key created for MCP; session and general API tokens are not accepted here',
                {retryable: false}
            )
        )
    );
}

function principalFor(
    user: user_t | undefined,
    token: string | undefined
): McpStreamPrincipal | undefined {
    const credentialId = mcpCredentialIdentity(user, token);
    if (!user || !credentialId) return undefined;
    return {
        username: user.username,
        userId: user.userId,
        organizationId: user.organizationId ?? null,
        credentialId,
        credentialExpiresAtMs:
            user.credentialExpiresAtMs ?? tokenExpiresAtMs(token)
    };
}

function streamPrincipal(req: express.Request): McpStreamPrincipal | undefined {
    return principalFor(req.user, req.token);
}

type BudgetKind = 'read' | 'write';

// Per-user read/write budget for a request that touches tenant data.
async function enforceRequestBudget(
    req: express.Request,
    kind: BudgetKind | undefined
) {
    if (!kind || !req.user) return;
    // The stable id, so no email address ends up in a shared store key.
    await consumeRateBudget(req.user.userId ?? req.user.username, kind);
}

/** Gives up on a stuck tool call; non-retryable so agents do not duplicate a running write */
async function withToolDeadline<T>(fn: () => Promise<T>): Promise<T> {
    const ms = tuning.mcp.toolTimeoutSec * 1000;
    let timer: NodeJS.Timeout | undefined;
    try {
        return await Promise.race([
            fn(),
            new Promise<never>((_resolve, reject) => {
                timer = setTimeout(
                    () =>
                        reject(
                            new McpError(
                                'timeout',
                                `Tool call exceeded ${tuning.mcp.toolTimeoutSec}s. It may still be running; do not retry a write.`,
                                {retryable: false}
                            )
                        ),
                    ms
                );
                timer.unref?.();
            })
        ]);
    } finally {
        if (timer) clearTimeout(timer);
    }
}

/** Progress only with a progressToken and SSE in Accept; SSE would break a JSON-only client */
function startProgress(
    req: express.Request,
    res: express.Response,
    message: McpMessage,
    intervalMs = 5_000
): () => void {
    const token = (
        message.params?._meta as {progressToken?: string | number} | undefined
    )?.progressToken;
    if (token === undefined || !req.accepts('text/event-stream')) {
        return () => {};
    }
    const startedAt = Date.now();
    const timer = setInterval(() => {
        if (res.writableEnded || res.destroyed) return;
        if (!res.headersSent) openElicitationStream(res);
        writeSseMessage(res, {
            jsonrpc: '2.0',
            method: 'notifications/progress',
            params: {
                progressToken: token,
                // No total: the work is uncountable and MCP reads progress without total as still going
                progress: Math.round((Date.now() - startedAt) / 1000),
                message: 'still working'
            }
        });
    }, intervalMs);
    timer.unref?.();
    return () => clearInterval(timer);
}

// Streams the pending elicitation and holds the response open; SSE is safe, nothing written yet
function openElicitationStream(res: express.Response): void {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
}

function writeSseMessage(res: express.Response, payload: unknown): void {
    // The peer may be gone; writing to a destroyed socket throws and would fake a tool failure
    if (res.writableEnded || res.destroyed) return;
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

type SessionState = 'live' | 'ended' | 'unknown';

// A cancelled request gets no JSON-RPC response; its stream just ends.
function endWithoutResponse(res: express.Response): void {
    if (res.writableEnded || res.destroyed) return;
    if (!res.headersSent) openElicitationStream(res);
    res.end();
}

// 2026-07-28 cancels a request by closing its response stream.
function closeSignal(res: express.Response): AbortSignal {
    const controller = new AbortController();
    res.once('close', () => {
        if (!res.writableFinished) {
            controller.abort('the client closed the response stream');
        }
    });
    return controller.signal;
}

/** What differs per era in a call to the core; the rest is the request. */
interface CoreCall {
    level: McpLevel | undefined;
    clientId: string | undefined;
    elicit: OperateElicit | undefined;
    resources: McpEventResourcePort | undefined;
    eventSubscriptions?: boolean;
    signal: AbortSignal | undefined;
    protocol?: RequestProtocol;
}

/** Request _meta trace wins over HTTP headers a proxy may have set for its hop */
function requestTraceContext(
    req: express.Request,
    message: McpMessage
): TraceContext | undefined {
    const meta = message.params?._meta;
    if (meta && ('traceparent' in meta || 'tracestate' in meta)) {
        return readTraceContext({
            traceparent: meta.traceparent,
            tracestate: meta.tracestate
        });
    }
    return readTraceContext({
        traceparent: req.get('traceparent'),
        tracestate: req.get('tracestate')
    });
}

/** Test seam: the interval is otherwise five seconds of real waiting. */
export const startProgressForTest = startProgress;

/** Test seam: how a stateless request learns its client went away. */
export const closeSignalForTest = closeSignal;

export function writeEventFrameForTest(
    res: express.Response,
    eventId: string,
    payload: unknown
): boolean {
    if (res.writableEnded || res.destroyed) return false;
    return res.write(`id: ${eventId}\ndata: ${JSON.stringify(payload)}\n\n`);
}

function gapNotification(uri?: string) {
    return {
        jsonrpc: '2.0',
        method: 'notifications/message',
        params: {
            level: 'warning',
            logger: 'fleet-manager-events',
            data: {
                code: 'history_gap',
                message:
                    'Retained event history no longer includes the requested position',
                ...(uri ? {uri} : {})
            }
        }
    };
}

/** Keeps the reader lease alive between polls so a long pass does not orphan the stream */
function holdReaderLease(sessionId: string, readerOwner: string) {
    let current = true;
    let renewing: Promise<void> | undefined;
    const timer = setInterval(() => {
        if (renewing || !current) return;
        renewing = mcpEventStreams
            .renewReader(sessionId, readerOwner)
            .then((renewed) => {
                current = renewed;
            })
            .catch(() => {
                current = false;
            })
            .finally(() => {
                renewing = undefined;
            });
    }, 2_000);
    timer.unref?.();
    return {
        current: () => current,
        /** Stops renewing and releases the lease once any renewal settles. */
        async release(): Promise<void> {
            clearInterval(timer);
            await renewing;
            await mcpEventStreams.releaseReader(sessionId, readerOwner);
        }
    };
}

// One stream frame: stored for replay first, then sent only while this reader holds the stream
async function appendAndSend(
    stream: {
        res: express.Response;
        sessionId: string;
        principal: McpStreamPrincipal;
        readerOwner: string;
    },
    payload: unknown
): Promise<boolean> {
    const {res, sessionId, principal, readerOwner} = stream;
    const id = await mcpEventStreams.appendFrame(
        sessionId,
        principal,
        payload,
        readerOwner
    );
    if (!(await mcpEventStreams.ownsReader(sessionId, readerOwner)))
        return false;
    return writeEventFrameForTest(
        res,
        transportEventId(sessionId, id),
        payload
    );
}

const EVENT_POLL_INTERVAL_MS = 1_000;
const KEEPALIVE_INTERVAL_MS = 15_000;

function openEventStream(res: express.Response): void {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    // Tells a buffering proxy (nginx) to pass each event on at once.
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
}

interface ListenStream {
    sessionId: string;
    readerOwner: string;
    uris: string[];
}

/** What the app reaches on the /mcp routes: the router WebRoutes mounts, and the shutdown drain. */
interface McpRouterSource {
    readonly router: express.Router;
    drainMcpEventStreams(): Promise<void>;
}

/** The /mcp routes and the streams they hold open; WebRoutes mounts the router. */
@Injectable()
export class McpRoutes implements McpRouterSource {
    private static readonly defaultEventResourceFactory: EventResourceFactory =
        (caller, authorizedRead) =>
            createMcpEventResources(caller, authorizedRead, {
                readPage: createEventJournal().readJournalPage
            });

    private static readonly mcpRateLimit = httpRouteLimit({
        name: 'mcp',
        capacityPerMin: tuning.http.rateLimitApiDocsPerMin
    });

    // Requests that read the event history, which is tenant data like fm_read.
    private static readonly EVENT_READ_METHODS = new Set([
        'resources/read',
        'resources/subscribe'
    ]);

    // Requests that do real work, so a client may want to stop them.
    private static readonly CANCELLABLE_METHODS = new Set([
        'tools/call',
        'resources/read'
    ]);

    // Client-caused refusals of the body parser; its server faults are not here.
    private static readonly BODY_REFUSALS = new Set([
        'entity.parse.failed',
        'entity.too.large',
        'charset.unsupported',
        'encoding.unsupported',
        'request.size.invalid'
    ]);

    public readonly router: express.Router;
    private readonly logger = getLogger('mcp');
    private activeEventStreams = 0;
    // Each open event stream and how to end it when the server stops.
    private readonly eventStreamClosers = new Map<
        express.Response,
        () => void
    >();
    private readonly eventStreamDrains = new Set<Promise<void>>();
    private readonly eventStreamRouteWork = new Set<Promise<void>>();
    // Newest stream per session wins; a reconnect ends the one it replaces here.
    private readonly sessionReaders = new Map<string, express.Response>();
    private eventResourceFactory = McpRoutes.defaultEventResourceFactory;
    private refreshMcpUser: IdentityAccessFacade['getUserFromToken'];
    private runRpc: RpcRun;

    public constructor(
        private readonly rpcExecutor: LiveRpcExecutor,
        private readonly sessions: McpSessions,
        private readonly docsMcp: FleetDocsMcp,
        private readonly operate: AgentOperate,
        private readonly metrics: McpMetrics,
        private readonly inputRequests: McpInputRequests,
        private readonly correlation: McpCorrelation,
        private readonly tenantPolicy: McpTenantPolicy,
        @Optional()
        private readonly identity: IdentityAccessFacade = new IdentityAccessFacade()
    ) {
        this.refreshMcpUser = this.identity.getUserFromToken.bind(
            this.identity
        );
        this.runRpc = this.rpcExecutor.runRpcAsUser.bind(this.rpcExecutor);
        this.router = this.buildRouter();
    }

    private async organizationAllowsMcp(
        principal: McpStreamPrincipal
    ): Promise<boolean> {
        return (
            await this.tenantPolicy.getEffectiveMcpPolicy(
                principal.organizationId ?? undefined
            )
        ).enabled;
    }

    public setMcpEventResourceFactoryForTest(
        factory: EventResourceFactory
    ): void {
        this.eventResourceFactory = factory;
    }

    public resetMcpEventResourceFactoryForTest(): void {
        this.eventResourceFactory = McpRoutes.defaultEventResourceFactory;
        this.refreshMcpUser = this.identity.getUserFromToken.bind(
            this.identity
        );
    }

    public setMcpUserRefreshForTest(
        refresh: IdentityAccessFacade['getUserFromToken']
    ): void {
        this.refreshMcpUser = refresh;
    }

    /** Test seam: the RPC every tool runs; undefined restores the real one. */
    public setMcpRpcExecutorForTest(run?: RpcRun): void {
        this.runRpc =
            run ?? this.rpcExecutor.runRpcAsUser.bind(this.rpcExecutor);
    }

    public async drainMcpEventStreams(): Promise<void> {
        for (const [response, close] of this.eventStreamClosers) {
            if (!response.writableEnded) close();
        }
        this.eventStreamClosers.clear();
        await Promise.allSettled([
            ...this.eventStreamRouteWork,
            ...this.eventStreamDrains
        ]);
    }

    public async serveMcpPost(req: express.Request, res: express.Response) {
        const message = req.body as McpMessage;
        const kind = McpRoutes.readMessageKind(res, message);
        if (!kind) return;
        if (kind !== 'request') {
            if (namesStatelessRevision(req.get('mcp-protocol-version'))) {
                McpRoutes.answerStatelessNonRequest(res, kind);
                return;
            }
            await this.serveSessionMessage(req, res, message, kind);
            return;
        }
        const protocol = McpRoutes.readProtocolOrRefuse(req, res, message);
        if (!protocol) return;
        if (protocol.era === 'stateless') {
            await this.serveStatelessRequest(req, res, message, protocol);
            return;
        }
        await this.serveSessionMessage(req, res, message, kind);
    }

    public async serveMcpGet(
        req: express.Request,
        res: express.Response
    ): Promise<void> {
        const sessionId = req.get('mcp-session-id');
        // Only a session has a stream; without one the answer must be 405.
        if (!sessionId) {
            res.setHeader('Allow', 'GET, POST, DELETE');
            res.status(405).json(
                errorResponse(
                    undefined,
                    new McpError(
                        'invalid_request',
                        'Open the event stream with the Mcp-Session-Id from initialize'
                    )
                )
            );
            return;
        }
        const principal = streamPrincipal(req);
        if (!principal || !req.user) {
            refuseNonMcpCredential(res);
            return;
        }
        if (!(await this.requireLiveSession(req, res, undefined))) return;
        let reader: EventReader | undefined;
        try {
            reader = await this.currentEventReader(req.token, principal);
        } catch {
            reader = undefined;
        }
        if (!reader) {
            res.status(401).json({error: 'MCP credential is no longer valid'});
            return;
        }
        let lastEventId: string | undefined;
        try {
            lastEventId = redisEventId(
                sessionId,
                req.get('last-event-id') ?? undefined
            );
        } catch (error) {
            res.status(400).json({error: describe(error)});
            return;
        }
        if (!(await this.hasEventStream(sessionId, principal))) {
            res.setHeader('Allow', 'POST, DELETE');
            res.status(405).json(
                errorResponse(
                    undefined,
                    new McpError(
                        'invalid_request',
                        'This session has no event stream'
                    )
                )
            );
            return;
        }
        if (this.activeEventStreams >= tuning.mcp.maxSessions) {
            res.status(503).json({
                error: 'MCP event stream connection limit reached'
            });
            return;
        }
        const readerOwner = randomUUID();
        if (
            !(await mcpEventStreams.acquireReader(
                sessionId,
                principal,
                readerOwner
            ))
        ) {
            res.status(404).json({
                error: 'Unknown or unauthorized MCP session'
            });
            return;
        }
        this.endSupersededReader(sessionId);
        this.sessionReaders.set(sessionId, res);
        this.activeEventStreams++;
        this.eventStreamClosers.set(res, () => res.end());
        let resolveDrain: () => void = () => {};
        const drained = new Promise<void>((resolve) => {
            resolveDrain = resolve;
        });
        this.eventStreamDrains.add(drained);
        let released = false;
        const lease = holdReaderLease(sessionId, readerOwner);
        const releaseConnection = () => {
            if (released) return;
            released = true;
            this.activeEventStreams--;
            this.eventStreamClosers.delete(res);
            if (this.sessionReaders.get(sessionId) === res)
                this.sessionReaders.delete(sessionId);
            void lease
                .release()
                .catch((error) =>
                    this.logger.warn(
                        'MCP event reader lease release failed: %s',
                        describe(error)
                    )
                )
                .finally(() => {
                    this.eventStreamDrains.delete(drained);
                    resolveDrain();
                });
        };
        res.once('close', releaseConnection);
        let replay: Awaited<ReturnType<typeof mcpEventStreams.replay>>;
        try {
            replay = await mcpEventStreams.replay(
                sessionId,
                principal,
                lastEventId
            );
        } catch (error) {
            releaseConnection();
            res.status(404).json({error: describe(error)});
            return;
        }

        const replayFrames = [] as typeof replay.frames;
        try {
            for (const frame of replay.frames) {
                const uri = resourceUriFromPayload(frame.payload);
                if (!uri) {
                    replayFrames.push(frame);
                    continue;
                }
                await reader.validate(uri);
                const message = frame.payload as {method?: unknown};
                if (message.method !== 'notifications/resources/updated') {
                    replayFrames.push(frame);
                    continue;
                }
                if ((await reader.poll(uri)).changed) replayFrames.push(frame);
            }
        } catch {
            releaseConnection();
            res.status(403).json({
                error: 'MCP resource permission was revoked'
            });
            return;
        }

        openEventStream(res);
        const stream = {res, sessionId, principal, readerOwner};
        if (replay.gap) {
            if (
                !(await mcpEventStreams.ownsReader(sessionId, readerOwner)) ||
                !(await appendAndSend(stream, gapNotification()))
            ) {
                res.end();
                releaseConnection();
                return;
            }
        }
        for (const frame of replayFrames) {
            if (
                !(await mcpEventStreams.ownsReader(sessionId, readerOwner)) ||
                !writeEventFrameForTest(
                    res,
                    transportEventId(sessionId, frame.id),
                    frame.payload
                )
            ) {
                res.end();
                releaseConnection();
                return;
            }
        }

        let stopped = false;
        res.once('close', () => {
            stopped = true;
        });
        await followEventSubscriptions({
            sessionId,
            principal,
            readerOwner,
            streams: mcpEventStreams,
            currentReader: () => this.currentEventReader(req.token, principal),
            policyEnabled: () => this.organizationAllowsMcp(principal),
            open: () => !stopped && !res.writableEnded && !res.destroyed,
            leaseCurrent: lease.current,
            deliver: ({uri, gap}) =>
                appendAndSend(
                    stream,
                    gap ? gapNotification(uri) : resourceUpdated(uri)
                ),
            reportFailure: (error) =>
                this.logger.warn(
                    'MCP event stream stopped session=%s: %s',
                    sessionId,
                    describe(error)
                ),
            pollIntervalMs: EVENT_POLL_INTERVAL_MS
        });
        if (!res.writableEnded) res.end();
        releaseConnection();
    }

    // Successful calls are audited in the core; denials and client rejections are logged here
    private auditDenial(
        req: express.Request,
        message: McpMessage,
        errorMessage: string,
        clientId?: string
    ) {
        const tool = String(message.params?.name ?? '');
        const isToolCall = message.method === 'tools/call';
        if (isToolCall && !this.docsMcp.isAuditableTool(tool) && !clientId) {
            return;
        }
        if (!req.user && !clientId) return;
        void logMcpTool({
            username: req.user?.username,
            organizationId: req.user?.organizationId ?? null,
            credentialId: mcpCredentialIdentity(req.user, req.token),
            clientId,
            tool: isToolCall ? tool : (clientId ?? 'mcp'),
            method:
                String(message.params?.arguments?.method ?? '') || undefined,
            success: false,
            errorMessage
        });
    }

    /** Which per-user budget a request spends; undefined for docs and protocol. */
    private requestBudgetKind(message: McpMessage): BudgetKind | undefined {
        if (message.method === 'tools/call') {
            const tool = String(message.params?.name ?? '');
            return this.docsMcp.isAuditableTool(tool)
                ? this.docsMcp.toolBudgetKind(tool, message.params?.arguments)
                : undefined;
        }
        // A listen stream and a task poll each read tenant state once per request.
        if (
            message.method === 'subscriptions/listen' ||
            TASK_METHODS.has(message.method ?? '')
        )
            return 'read';
        return McpRoutes.EVENT_READ_METHODS.has(message.method ?? '') &&
            isMcpEventUri(String(message.params?.uri ?? ''))
            ? 'read'
            : undefined;
    }

    /** A retry answering an approval spends a read; the asking attempt already spent the write */
    private statelessBudgetKind(
        req: express.Request,
        message: McpMessage,
        protocol: Extract<RequestProtocol, {era: 'stateless'}>
    ): BudgetKind | undefined {
        const kind = this.requestBudgetKind(message);
        if (kind !== 'write' || !req.user) return kind;
        return retryCarriesIssuedState(
            approvalCallOf(req.user, req.token, message, protocol),
            message.params?.requestState
        )
            ? 'read'
            : kind;
    }

    /** Governance gates per message: allow-list, level, org switch, rate budget; undefined if refused */
    private async admitMessage(
        req: express.Request,
        res: express.Response,
        message: McpMessage,
        admission: {
            clientId: string | undefined;
            budget: BudgetKind | undefined;
        }
    ): Promise<{level: McpLevel | undefined} | undefined> {
        const {clientId} = admission;
        const refuse = (err: McpError) => {
            recordMcpDenial(err.reason);
            this.auditDenial(req, message, err.message, clientId);
            res.status(403).json(errorResponse(requestIdOf(message), err));
            return undefined;
        };
        const claimedClientId = req.get('x-mcp-client') ?? undefined;
        if (!clientAllowed(claimedClientId, req.user?.credentialAudience)) {
            return refuse(
                new McpError(
                    'client_not_allowed',
                    'MCP client is not allowed or is not bound to this key',
                    {retryable: false}
                )
            );
        }
        // Org switch for a principal; null org fails closed; no-user is gated upstream, docs only
        if (!req.user) return {level: undefined};
        const level = mcpIssuedCredentialLevel(req.user);
        if (!level) {
            refuseNonMcpCredential(res);
            return undefined;
        }
        const policy = await this.tenantPolicy.getEffectiveMcpPolicy(
            req.user.organizationId
        );
        if (!policy.enabled) {
            return refuse(
                new McpError(
                    'mcp_disabled',
                    'MCP is disabled for this organization',
                    {
                        retryable: false
                    }
                )
            );
        }
        // Rate budget is a governance gate: a 403 attributed to the client, not a dispatched call
        try {
            await enforceRequestBudget(req, admission.budget);
        } catch (err) {
            if (!(err instanceof McpError)) throw err;
            return refuse(err);
        }
        return {level};
    }

    // Times one tools/call; only registered tool names become labels, so clients cannot grow them
    private timeToolCall(message: McpMessage) {
        if (message.method !== 'tools/call') return undefined;
        const name = String(message.params?.name ?? '');
        const tool = this.docsMcp.isKnownTool(name) ? name : 'unknown';
        const startedAt = Date.now();
        return {
            finish: (outcome: 'success' | 'error') => {
                this.metrics.recordMcpToolCall(
                    tool,
                    outcome,
                    Date.now() - startedAt
                );
            }
        };
    }

    // Bounded labels only: a tool name the server does not know becomes 'unknown'.
    private spanFor(
        message: McpMessage,
        call: CoreCall,
        trace: TraceContext | undefined
    ): McpSpan {
        const name = String(message.params?.name ?? '');
        return startMcpSpan({
            method: String(message.method ?? ''),
            toolName:
                message.method === 'tools/call'
                    ? this.docsMcp.isKnownTool(name)
                        ? name
                        : 'unknown'
                    : undefined,
            protocolVersion: call.protocol?.version,
            parent: trace
        });
    }

    private buildRouter(): express.Router {
        const router = express.Router();
        const requireMcpBearer: express.RequestHandler = (req, res, next) =>
            McpRoutes.checkMcpBearer(
                req,
                res,
                next,
                this.identity.unauthorizedUser().username
            );
        router.use(McpRoutes.validateMcpTransport);
        router.post(
            '/',
            requireMcpBearer,
            requireMcpAccess,
            McpRoutes.mcpRateLimit,
            express.json({limit: '4mb'}),
            this.serveMcpPost.bind(this)
        );
        router.get(
            '/',
            McpRoutes.refuseStatelessStreamMethods,
            requireMcpBearer,
            requireMcpAccess,
            McpRoutes.mcpRateLimit,
            (req, res) => this.trackRouteWork(this.serveMcpGet(req, res))
        );

        // Gives a host calling terminateSession() a clean 204 instead of an SDK throw about a 404
        router.delete(
            '/',
            McpRoutes.refuseStatelessStreamMethods,
            requireMcpBearer,
            requireMcpAccess,
            McpRoutes.mcpRateLimit,
            this.endSession.bind(this)
        );

        // Body parse failures answer as JSON-RPC: parse error for bad JSON, else invalid request
        router.use(this.refuseUnreadableBody.bind(this));
        return router;
    }

    private endSession(req: express.Request, res: express.Response): void {
        const sessionId = req.get('mcp-session-id');
        if (sessionId && req.user) {
            void this.sessions
                .elicitationBroker()
                .deleteSession(sessionId, callerFor(req.user, req.token))
                .catch((error) =>
                    this.logger.warn(
                        'MCP elicitation session cleanup failed: %s',
                        error instanceof Error ? error.message : String(error)
                    )
                );
            const principal = streamPrincipal(req);
            if (principal) {
                void mcpEventStreams
                    .deleteSession(sessionId, principal)
                    .catch((error) =>
                        this.logger.warn(
                            'MCP durable session cleanup failed: %s',
                            error instanceof Error
                                ? error.message
                                : String(error)
                        )
                    )
                    .finally(() => res.status(204).end());
                return;
            }
        }
        res.status(204).end();
    }

    private refuseUnreadableBody(
        err: unknown,
        _req: express.Request,
        res: express.Response,
        next: express.NextFunction
    ): void {
        const failure = err as {type?: unknown; status?: unknown};
        if (
            res.headersSent ||
            typeof failure.type !== 'string' ||
            !McpRoutes.BODY_REFUSALS.has(failure.type) ||
            typeof failure.status !== 'number'
        ) {
            next(err);
            return;
        }
        const status = failure.status;
        const parseFailed = failure.type === 'entity.parse.failed';
        res.status(status).json(
            errorResponse(
                undefined,
                new McpError(
                    parseFailed ? 'parse_error' : 'invalid_request',
                    parseFailed
                        ? 'The body is not valid JSON'
                        : 'The body could not be read as one JSON-RPC message'
                )
            )
        );
    }

    // Stream work a shutdown drain waits for, until it settles.
    private async trackRouteWork(work: Promise<void>): Promise<void> {
        this.eventStreamRouteWork.add(work);
        await work.finally(() => this.eventStreamRouteWork.delete(work));
    }

    private endSupersededReader(sessionId: string): void {
        const previous = this.sessionReaders.get(sessionId);
        if (previous && !previous.writableEnded) previous.end();
    }

    // Every RPC runs as this user so the component permission layer decides what succeeds
    private userExecutor(user: user_t) {
        return (method: string, params: Record<string, unknown>) =>
            this.runRpc(user, method, params);
    }

    private executorFor(user: user_t | undefined) {
        return user ? this.userExecutor(user) : undefined;
    }

    // The governed event reads for this credential, at this level, right now.
    private eventReaderFor(
        user: user_t,
        principal: McpStreamPrincipal,
        level: McpLevel
    ) {
        const execute = this.userExecutor(user);
        const caller = {
            username: user.username,
            userId: user.userId,
            credentialId: principal.credentialId,
            organizationId: principal.organizationId
        };
        return this.eventResourceFactory(caller, (request) =>
            this.operate.operateRead(
                {
                    execute,
                    caller,
                    level,
                    role: effectiveMcpRole(user),
                    audit: async () => null
                },
                request
            )
        );
    }

    private eventResourcesFor(
        req: express.Request,
        level: McpLevel,
        sessionId: string
    ): McpEventResourcePort | undefined {
        const principal = streamPrincipal(req);
        if (!principal || !req.user) return undefined;
        const helper = this.eventReaderFor(req.user, principal, level);
        return {
            read: helper.read,
            async subscribe(uri: string) {
                const parsed = parseMcpEventUri(uri);
                if (uri !== parsed.canonicalUri) {
                    throw new McpError(
                        'invalid_params',
                        `Subscribe to the canonical URI ${parsed.canonicalUri}`
                    );
                }
                await helper.validate(uri);
                await mcpEventStreams.subscribe(sessionId, principal, {
                    uri,
                    cursor: await McpRoutes.baselineCursor(helper, uri)
                });
            },
            async unsubscribe(uri: string) {
                await mcpEventStreams.unsubscribe(sessionId, principal, uri);
            }
        };
    }

    // Built per read so a credential that cannot read events fails only that read
    private statelessEventResources(
        req: express.Request,
        level: McpLevel
    ): McpEventResourcePort | undefined {
        const principal = streamPrincipal(req);
        const user = req.user;
        if (!principal || !user) return undefined;
        return {
            read: (uri) => this.eventReaderFor(user, principal, level).read(uri)
        };
    }

    // Routes an elicitation answer to the waiting call on any instance; this POST only acks
    private async serveElicitationAnswer(
        req: express.Request,
        res: express.Response,
        message: McpMessage
    ): Promise<void> {
        if (!req.user) {
            res.status(401).json({error: 'Unauthorized'});
            return;
        }
        let settled: boolean;
        try {
            settled = await this.sessions
                .elicitationBroker()
                .settle(
                    req.get('mcp-session-id') ?? undefined,
                    callerFor(req.user, req.token),
                    String(message.id),
                    message.result ?? {action: 'cancel'}
                );
        } catch (error) {
            this.logger.warn(
                'MCP elicitation answer not routed: %s',
                error instanceof Error ? error.message : String(error)
            );
            res.status(503).json(
                errorResponse(
                    message.id ?? null,
                    new McpError(
                        'operation_unavailable',
                        'The answer could not be delivered; send it again',
                        {retryable: true}
                    )
                )
            );
            return;
        }
        // A late or unknown answer is 400; a 404 would wrongly tell the client its session ended
        if (!settled) {
            res.status(400).json(
                errorResponse(
                    undefined,
                    new McpError(
                        'invalid_params',
                        'No elicitation is waiting for this id on this session',
                        {retryable: false}
                    )
                )
            );
            return;
        }
        res.status(202).end();
    }

    // Cancellation is fire and forget: always 202, unknown or finished requests are ignored
    private async serveCancellation(
        req: express.Request,
        res: express.Response,
        message: McpMessage
    ): Promise<void> {
        const requestId = message.params?.requestId;
        const sessionId = req.get('mcp-session-id');
        if (
            req.user &&
            sessionId &&
            (typeof requestId === 'string' || typeof requestId === 'number')
        ) {
            const reason =
                typeof message.params?.reason === 'string'
                    ? message.params.reason.slice(0, 200)
                    : 'no reason given';
            await this.cancelRunningRequest(
                sessionId,
                callerFor(req.user, req.token),
                {
                    requestId,
                    reason
                }
            );
        }
        res.status(202).end();
    }

    private async cancelRunningRequest(
        sessionId: string,
        owner: ElicitationOwner,
        request: {requestId: string | number; reason: string}
    ): Promise<void> {
        try {
            const stopped = await this.sessions
                .elicitationBroker()
                .cancelCall(
                    sessionId,
                    owner,
                    request.requestId,
                    request.reason
                );
            this.logger.info(
                'MCP client cancelled request %s (%s): %s',
                JSON.stringify(request.requestId),
                stopped ? 'stopped' : 'not running',
                request.reason
            );
        } catch (error) {
            this.logger.warn(
                'MCP cancellation not routed: %s',
                error instanceof Error ? error.message : String(error)
            );
        }
    }

    // Lets the operate layer ask the human; the first call flips the response to SSE
    private buildElicitor(
        res: express.Response,
        session: {
            sessionId: string;
            owner: ElicitationOwner;
            protocolVersion: string | undefined;
            signal: AbortSignal | undefined;
        }
    ): OperateElicit {
        const {sessionId, owner, protocolVersion, signal} = session;
        return async (request) => {
            const requestId = `elicit-${randomUUID()}`;
            if (!res.headersSent) openElicitationStream(res);
            // Registered before it is sent, so the answer cannot outrun its wait.
            const pending = await this.sessions
                .elicitationBroker()
                .openElicitation(sessionId, owner, requestId);
            if (!pending) return readElicitationAnswer({action: 'cancel'});
            // A hung-up client can never answer; give up at once instead of the full timeout
            const abandon = () =>
                void this.sessions
                    .elicitationBroker()
                    .cancel(sessionId, owner, requestId);
            res.once('close', abandon);
            if (res.destroyed) abandon();
            // The call that asked was cancelled: withdraw the prompt as well.
            const withdraw = () => {
                writeSseMessage(res, {
                    jsonrpc: '2.0',
                    method: 'notifications/cancelled',
                    params: {
                        requestId,
                        reason: 'The request that asked was cancelled'
                    }
                });
                abandon();
            };
            signal?.addEventListener('abort', withdraw, {once: true});
            if (signal?.aborted) withdraw();
            // A comment frame every 15s resets Node's idle timer that would kill long waits
            const heartbeat = setInterval(() => {
                if (!res.writableEnded) res.write(': keepalive\n\n');
            }, 15_000);
            heartbeat.unref?.();
            try {
                writeSseMessage(
                    res,
                    buildElicitationRequest(requestId, request.message, {
                        allowRemember: request.allowRemember,
                        longestRemember: request.longestRemember,
                        protocolVersion
                    })
                );
                return readElicitationAnswer(await pending.answer);
            } finally {
                clearInterval(heartbeat);
                res.off('close', abandon);
                signal?.removeEventListener('abort', withdraw);
            }
        };
    }

    private async createDurableSession(
        req: express.Request
    ): Promise<string | undefined> {
        try {
            const principal = streamPrincipal(req);
            if (!principal)
                throw new Error('MCP credential identity unavailable');
            return await mcpEventStreams.createSession(principal);
        } catch (error) {
            this.logger.warn(
                `MCP durable session not created: ${
                    error instanceof Error ? error.message : String(error)
                }`
            );
            return undefined;
        }
    }

    // Records the session and says if the client can be prompted; undefined means sessionless
    private async registerSession(
        owner: ElicitationOwner,
        elicitation: boolean,
        durableId: string | undefined
    ): Promise<string | undefined> {
        try {
            return await this.sessions
                .elicitationBroker()
                .createSession(owner, {elicitation}, durableId);
        } catch (error) {
            this.logger.warn(
                `MCP session not recorded: ${
                    error instanceof Error ? error.message : String(error)
                }`
            );
            return undefined;
        }
    }

    // A durable session that could not be recorded is dropped now rather than left to expire
    private dropDurableSession(req: express.Request, durableId: string): void {
        const principal = streamPrincipal(req);
        if (!principal) return;
        void mcpEventStreams
            .deleteSession(durableId, principal)
            .catch((error) =>
                this.logger.warn(
                    'MCP durable session cleanup failed: %s',
                    error instanceof Error ? error.message : String(error)
                )
            );
    }

    /** Every session handed out is recorded so ended ones 404; clients without stream or prompts need none */
    private async openSession(
        req: express.Request,
        message: McpMessage
    ): Promise<{id: string; durable: boolean} | undefined> {
        if (!req.user) return undefined;
        const durableId = await this.createDurableSession(req);
        const elicitation = clientDeclaredElicitation(message);
        if (!durableId && !elicitation) return undefined;
        const id = await this.registerSession(
            callerFor(req.user, req.token),
            elicitation,
            durableId
        );
        if (!id && durableId) this.dropDurableSession(req, durableId);
        return id ? {id, durable: id === durableId} : undefined;
    }

    private async sessionState(
        sessionId: string,
        owner: ElicitationOwner
    ): Promise<SessionState> {
        try {
            return (await this.sessions
                .elicitationBroker()
                .isLiveSession(sessionId, owner))
                ? 'live'
                : 'ended';
        } catch (error) {
            this.logger.warn(
                'MCP session not checked: %s',
                error instanceof Error ? error.message : String(error)
            );
            return 'unknown';
        }
    }

    /** A named session is served only while live: 404 when ended, 503 when the store cannot say */
    private async requireLiveSession(
        req: express.Request,
        res: express.Response,
        id: string | number | undefined
    ): Promise<boolean> {
        const sessionId = req.get('mcp-session-id');
        if (!sessionId) return true;
        const state = req.user
            ? await this.sessionState(sessionId, callerFor(req.user, req.token))
            : 'ended';
        if (state === 'live') return true;
        if (state === 'unknown') {
            res.status(503).json(
                errorResponse(
                    id,
                    new McpError(
                        'operation_unavailable',
                        'The MCP session could not be checked; send it again',
                        {retryable: true}
                    )
                )
            );
            return false;
        }
        res.status(404).json(
            errorResponse(
                id,
                new McpError(
                    'session_not_found',
                    'This MCP session has ended; initialize a new one',
                    {retryable: false}
                )
            )
        );
        return false;
    }

    private async trackCancellable(
        req: express.Request,
        message: McpMessage,
        sessionId: string | undefined
    ): Promise<TrackedCall | undefined> {
        const id = requestIdOf(message);
        if (
            !req.user ||
            !sessionId ||
            id === undefined ||
            !McpRoutes.CANCELLABLE_METHODS.has(message.method ?? '')
        ) {
            return undefined;
        }
        return this.sessions
            .elicitationBroker()
            .trackCall(sessionId, callerFor(req.user, req.token), id);
    }

    /** A session-era message: initialize, sessions, elicitation on the stream. */
    private async serveSessionMessage(
        req: express.Request,
        res: express.Response,
        message: McpMessage,
        kind: McpMessageKind
    ): Promise<void> {
        // initialize starts a new session, whatever header it carries.
        const requestedSessionId =
            message.method === 'initialize'
                ? undefined
                : (req.get('mcp-session-id') ?? undefined);
        if (
            requestedSessionId &&
            !(await this.requireLiveSession(req, res, requestIdOf(message)))
        ) {
            return;
        }
        if (kind === 'response') {
            await this.serveElicitationAnswer(req, res, message);
            return;
        }
        if (message.method === 'notifications/cancelled') {
            await this.serveCancellation(req, res, message);
            return;
        }
        const clientId = attributedMcpClient(
            req.get('x-mcp-client') ?? undefined,
            req.user?.credentialAudience
        );
        const admitted = await this.admitMessage(req, res, message, {
            clientId,
            budget: this.requestBudgetKind(message)
        });
        if (!admitted) return;
        const {level} = admitted;
        const created =
            message.method === 'initialize'
                ? await this.openSession(req, message)
                : undefined;
        if (created) res.setHeader('Mcp-Session-Id', created.id);
        const sessionId = requestedSessionId ?? created?.id;
        const resourceSessionId =
            requestedSessionId ?? (created?.durable ? created.id : undefined);
        const resources =
            req.user && resourceSessionId && level
                ? this.eventResourcesFor(req, level, resourceSessionId)
                : undefined;
        const tracked = await this.trackCancellable(
            req,
            message,
            requestedSessionId
        );
        // Only offer elicitation when this client said it can show a prompt.
        const owner = req.user ? callerFor(req.user, req.token) : undefined;
        const elicit =
            owner &&
            sessionId &&
            (await this.sessions
                .elicitationBroker()
                .supportsElicitation(sessionId, owner))
                ? this.buildElicitor(res, {
                      sessionId,
                      owner,
                      protocolVersion:
                          req.get('mcp-protocol-version') ?? undefined,
                      signal: tracked?.signal
                  })
                : undefined;
        try {
            await this.dispatchToCore(req, res, message, {
                level,
                clientId,
                elicit,
                resources,
                signal: tracked?.signal
            });
        } finally {
            void tracked?.release();
        }
    }

    /** A 2026-07-28 request: same gates and core, no session; approvals are retries */
    private async serveStatelessRequest(
        req: express.Request,
        res: express.Response,
        message: McpMessage,
        protocol: Extract<RequestProtocol, {era: 'stateless'}>
    ): Promise<void> {
        const clientId = attributedMcpClient(
            req.get('x-mcp-client') ?? undefined,
            req.user?.credentialAudience
        );
        const admitted = await this.admitMessage(req, res, message, {
            clientId,
            budget: this.statelessBudgetKind(req, message, protocol)
        });
        if (!admitted) return;
        const {level} = admitted;
        if (message.method === 'subscriptions/listen') {
            await this.trackRouteWork(
                this.serveSubscriptionsListen(req, res, message, level)
            );
            return;
        }
        let elicit: OperateElicit | undefined;
        try {
            elicit = await this.statelessElicitor(req, message, protocol);
        } catch (error) {
            if (error instanceof McpError) recordMcpDenial(error.reason);
            this.auditDenial(
                req,
                message,
                error instanceof Error ? error.message : String(error),
                clientId
            );
            res.json(errorResponse(requestIdOf(message), error, 'stateless'));
            return;
        }
        await this.dispatchToCore(req, res, message, {
            level,
            clientId,
            elicit,
            resources:
                req.user && level
                    ? this.statelessEventResources(req, level)
                    : undefined,
            eventSubscriptions: Boolean(level) && mcpEventStreams.available(),
            signal: closeSignal(res),
            protocol
        });
    }

    /** Asks a human only if the client declared a form prompt; a retry's echoed state is verified first */
    private async statelessElicitor(
        req: express.Request,
        message: McpMessage,
        protocol: Extract<RequestProtocol, {era: 'stateless'}>
    ): Promise<OperateElicit | undefined> {
        if (message.method !== 'tools/call' || !req.user) return undefined;
        const call = approvalCallOf(req.user, req.token, message, protocol);
        const answered = await this.inputRequests.readApprovalRetry(call, {
            inputResponses: message.params?.inputResponses,
            requestState: message.params?.requestState
        });
        return declaresFormElicitation(protocol.meta.clientCapabilities)
            ? approvalElicitor(call, answered)
            : undefined;
    }

    // Joins an external trace to the audit rows that carry this correlation id.
    private logJoinedTrace(
        message: McpMessage,
        call: {correlationId: string; trace: TraceContext}
    ): void {
        this.logger.info(
            'MCP request method=%s correlationId=%s traceId=%s parentId=%s',
            message.method,
            call.correlationId,
            call.trace.traceId,
            call.trace.parentId
        );
    }

    /** Runs one request through the shared core and writes what it returns. */
    private async dispatchToCore(
        req: express.Request,
        res: express.Response,
        message: McpMessage,
        call: CoreCall
    ): Promise<void> {
        const era = call.protocol?.era ?? 'session';
        const owner = req.user ? callerFor(req.user, req.token) : undefined;
        // One id per tool call, shared by the doorway row and every rpc row, so one query finds all
        const correlationId = randomUUID();
        const trace = requestTraceContext(req, message);
        if (trace) this.logJoinedTrace(message, {correlationId, trace});
        const stopProgress = startProgress(req, res, message);
        const timing = this.timeToolCall(message);
        const span = this.spanFor(message, call, trace);
        try {
            const reply = await withToolDeadline(() =>
                untilCancelled(
                    call.signal,
                    this.correlation.withCallContext(
                        {correlationId, trace},
                        () =>
                            this.docsMcp.handleRequest(message, {
                                execute: this.executorFor(req.user),
                                level: call.level,
                                role: effectiveMcpRole(req.user),
                                elicit: call.elicit,
                                resources: call.resources,
                                eventSubscriptions: call.eventSubscriptions,
                                protocolVersions:
                                    STREAMABLE_HTTP_PROTOCOL_VERSIONS,
                                protocol: call.protocol,
                                signal: call.signal,
                                operations: {
                                    reserve: reserveOperation,
                                    get: getOperation,
                                    registerRecovery: registerOperationRecovery,
                                    getRecovery: getOperationRecovery,
                                    linkRecoveryJob: linkOperationRecoveryJob,
                                    findRecoveryJob: findOperationRecoveryJob,
                                    start: startOperation,
                                    canExecute: canExecuteOperation,
                                    finishExecution: finishOperationExecution,
                                    recordSuccess: recordOperationSuccess,
                                    recordDefinitiveFailure:
                                        recordDefinitiveOperationFailure,
                                    recordOutcomeUnknown:
                                        recordOperationOutcomeUnknown
                                },
                                caller: owner,
                                audit: req.user
                                    ? (entry) =>
                                          logMcpTool({
                                              username: req.user?.username,
                                              organizationId:
                                                  req.user?.organizationId ??
                                                  null,
                                              credentialId:
                                                  mcpCredentialIdentity(
                                                      req.user,
                                                      req.token
                                                  ),
                                              correlationId,
                                              traceId: trace?.traceId,
                                              clientId: call.clientId,
                                              ...entry
                                          })
                                    : undefined
                            })
                    )
                )
            );
            timing?.finish(callFailed(reply) ? 'error' : 'success');
            span.end({
                failed: callFailed(reply),
                errorType: replyErrorType(reply)
            });
            // Once an elicitation went out, the reply goes on the open SSE stream, not a JSON body
            if (res.headersSent) {
                if (reply) writeSseMessage(res, reply);
                res.end();
                return;
            }
            if (!reply) {
                res.status(202).end();
                return;
            }
            res.status(replyStatus(reply, era)).json(reply);
        } catch (error) {
            timing?.finish('error');
            span.end({
                failed: true,
                errorType: error instanceof McpError ? error.reason : 'internal'
            });
            if (error instanceof McpError) recordMcpDenial(error.reason);
            this.auditDenial(
                req,
                message,
                error instanceof Error ? error.message : String(error)
            );
            if (isCancellation(error)) {
                endWithoutResponse(res);
                return;
            }
            const failure = errorResponse(requestIdOf(message), error, era);
            if (res.headersSent) {
                writeSseMessage(res, failure);
                res.end();
                return;
            }
            res.json(failure);
        } finally {
            // Runs on every exit, throws included, so no interval writes to a finished response
            stopProgress();
        }
    }

    // A live session without a durable stream (none made, or no Redis) gets 405 for SSE
    private async hasEventStream(
        sessionId: string,
        principal: McpStreamPrincipal
    ): Promise<boolean> {
        try {
            return Boolean(
                await mcpEventStreams.getSession(sessionId, principal)
            );
        } catch (error) {
            this.logger.warn(
                'MCP event stream unavailable: %s',
                error instanceof Error ? error.message : String(error)
            );
            return false;
        }
    }

    /** The credential as it is now plus its allowed event reads; undefined once it stops admitting */
    private async currentEventReader(
        token: string | undefined,
        principal: McpStreamPrincipal
    ): Promise<EventReader | undefined> {
        const user = await this.refreshMcpUser(token);
        const refreshed = principalFor(user, token);
        const level = mcpIssuedCredentialLevel(user);
        if (
            !user ||
            !refreshed ||
            !McpRoutes.principalsMatch(principal, refreshed) ||
            !level
        )
            return undefined;
        return this.eventReaderFor(user, principal, level);
    }

    /** Checks each URI against the current credential, then records them; none if any is refused */
    private async openListenStream(
        user: user_t,
        principal: McpStreamPrincipal,
        request: {level: McpLevel; notifications: unknown}
    ): Promise<ListenStream> {
        const uris = McpRoutes.readListenUris(request.notifications);
        const reader = this.eventReaderFor(user, principal, request.level);
        const subscriptions: {uri: string; cursor: string}[] = [];
        for (const uri of uris) {
            await reader.validate(uri);
            subscriptions.push({
                uri,
                cursor: await McpRoutes.baselineCursor(reader, uri)
            });
        }
        if (
            !mcpEventStreams.available() ||
            this.activeEventStreams >= tuning.mcp.maxSessions
        ) {
            throw streamUnavailable('No event stream can be opened right now');
        }
        let sessionId: string;
        try {
            sessionId = await mcpEventStreams.createSession(principal);
        } catch (error) {
            this.logger.warn(
                'MCP listen stream not created: %s',
                describe(error)
            );
            throw streamUnavailable('No event stream can be opened right now');
        }
        return McpRoutes.claimListenStream(
            sessionId,
            principal,
            subscriptions,
            uris
        );
    }

    /** subscriptions/listen: acks, then streams updates per changed URI until closed or not admitted */
    private async serveSubscriptionsListen(
        req: express.Request,
        res: express.Response,
        message: McpMessage,
        level: McpLevel | undefined
    ): Promise<void> {
        const id = requestIdOf(message) ?? null;
        const principal = streamPrincipal(req);
        const user = req.user;
        if (!user || !principal || !level) {
            res.json(
                errorResponse(
                    id,
                    new McpError(
                        'permission_denied',
                        'Event subscriptions need a credential issued for MCP'
                    ),
                    'stateless'
                )
            );
            return;
        }
        let opened: ListenStream;
        try {
            opened = await this.openListenStream(user, principal, {
                level,
                notifications: message.params?.notifications
            });
        } catch (error) {
            res.json(errorResponse(id, error, 'stateless'));
            return;
        }
        await this.followListenStream(req, res, {id, principal, ...opened});
    }

    private async followListenStream(
        req: express.Request,
        res: express.Response,
        stream: ListenStream & {
            id: string | number | null;
            principal: McpStreamPrincipal;
        }
    ): Promise<void> {
        const {id, principal, sessionId, readerOwner, uris} = stream;
        const tag = {[META_SUBSCRIPTION_ID]: id};
        let lastFailure: unknown;
        const lease = holdReaderLease(sessionId, readerOwner);
        const keepalive = setInterval(() => {
            if (!res.writableEnded) res.write(': keepalive\n\n');
        }, KEEPALIVE_INTERVAL_MS);
        keepalive.unref?.();
        this.activeEventStreams++;
        this.eventStreamClosers.set(res, () => {
            writeSseMessage(res, {
                jsonrpc: '2.0',
                id,
                result: {resultType: 'complete', _meta: tag}
            });
            res.end();
        });
        let resolveDrain: () => void = () => {};
        this.eventStreamDrains.add(
            new Promise<void>((resolve) => {
                resolveDrain = resolve;
            })
        );
        let closedByClient = false;
        res.once('close', () => {
            closedByClient = true;
        });
        try {
            openEventStream(res);
            writeSseMessage(res, {
                jsonrpc: '2.0',
                method: 'notifications/subscriptions/acknowledged',
                params: {
                    _meta: tag,
                    notifications: uris.length
                        ? {resourceSubscriptions: uris}
                        : {}
                }
            });
            const end = await followEventSubscriptions({
                sessionId,
                principal,
                readerOwner,
                streams: mcpEventStreams,
                currentReader: () =>
                    this.currentEventReader(req.token, principal),
                policyEnabled: () => this.organizationAllowsMcp(principal),
                open: () =>
                    !closedByClient && !res.writableEnded && !res.destroyed,
                leaseCurrent: lease.current,
                // A retention gap is a change too: reading the URI reports it.
                deliver: async ({uri}) =>
                    !res.writableEnded &&
                    !res.destroyed &&
                    res.write(
                        `data: ${JSON.stringify(resourceUpdated(uri, tag))}\n\n`
                    ),
                reportFailure: (error) => {
                    lastFailure = error;
                    this.logger.warn(
                        'MCP listen stream stopped id=%s: %s',
                        JSON.stringify(id),
                        describe(error)
                    );
                },
                pollIntervalMs: EVENT_POLL_INTERVAL_MS
            });
            if (end !== 'closed' && !res.writableEnded) {
                const error =
                    end === 'failed' ? lastFailure : LISTEN_END_ERRORS[end]();
                writeSseMessage(res, errorResponse(id, error, 'stateless'));
            }
        } finally {
            clearInterval(keepalive);
            if (!res.writableEnded) res.end();
            this.activeEventStreams--;
            this.eventStreamClosers.delete(res);
            await lease
                .release()
                .then(() => mcpEventStreams.deleteSession(sessionId, principal))
                .catch((error) =>
                    this.logger.warn(
                        'MCP listen stream cleanup failed: %s',
                        describe(error)
                    )
                )
                .finally(resolveDrain);
        }
    }

    private static validateMcpTransport(
        req: express.Request,
        res: express.Response,
        next: express.NextFunction
    ): void {
        if (
            !mcpOriginAllowed(
                req.get('origin') ?? undefined,
                fmPublicBaseUrl() ?? ''
            )
        ) {
            res.status(403).json(
                errorResponse(
                    undefined,
                    new McpError(
                        'permission_denied',
                        'MCP Origin is not allowed'
                    )
                )
            );
            return;
        }
        const version = req.get('mcp-protocol-version');
        if (version && !STREAMABLE_HTTP_PROTOCOL_VERSIONS.includes(version)) {
            res.status(400).json(
                errorResponse(
                    undefined,
                    McpRoutes.unsupportedVersionHeader(version)
                )
            );
            return;
        }
        next();
    }

    // Known unserved revisions keep the session-era answer; unknown ones get the 2026-07-28 error
    private static unsupportedVersionHeader(version: string): McpError {
        if (protocolEraOf(version)) {
            return new McpError(
                'invalid_request',
                'Unsupported MCP-Protocol-Version'
            );
        }
        return unsupportedProtocolVersion(
            version,
            STREAMABLE_HTTP_PROTOCOL_VERSIONS
        );
    }

    /** 2026-07-28 has no GET stream or session to DELETE; it uses subscriptions/listen */
    private static refuseStatelessStreamMethods(
        req: express.Request,
        res: express.Response,
        next: express.NextFunction
    ): void {
        if (!namesStatelessRevision(req.get('mcp-protocol-version'))) {
            next();
            return;
        }
        res.setHeader('Allow', 'POST');
        res.status(405).json(
            errorResponse(
                undefined,
                new McpError(
                    'invalid_request',
                    'This revision has no GET stream or session; POST subscriptions/listen instead'
                )
            )
        );
    }

    /** Bearer header only; per RFC 6750/9728 a bad token gets a challenge, an IdP outage gets 503 */
    private static checkMcpBearer(
        req: express.Request,
        res: express.Response,
        next: express.NextFunction,
        unauthorizedUsername: string
    ): void {
        if (!BEARER_HEADER.test(req.get('authorization') ?? '')) {
            challengeForToken(res);
            return;
        }
        if (req.authFailure === 'unavailable') {
            McpRoutes.answerIdentityUnavailable(res);
            return;
        }
        if (!req.user || req.user.username === unauthorizedUsername) {
            McpRoutes.refuseInvalidToken(
                res,
                'The access token is not valid here'
            );
            return;
        }
        next();
    }

    private static refuseInvalidToken(
        res: express.Response,
        description: string
    ): void {
        res.setHeader('WWW-Authenticate', mcpBearerChallenge(description));
        res.status(401).json(
            errorResponse(
                undefined,
                new McpError('not_authenticated', description, {
                    retryable: false
                })
            )
        );
    }

    private static answerIdentityUnavailable(res: express.Response): void {
        res.setHeader('Retry-After', String(tuning.mcp.authRetryAfterSec));
        res.status(503).json(
            errorResponse(
                undefined,
                new McpError(
                    'operation_unavailable',
                    'The sign-in service could not check the token; try again',
                    {retryable: true}
                )
            )
        );
    }

    private static principalsMatch(
        left: McpStreamPrincipal,
        right: McpStreamPrincipal
    ): boolean {
        return (
            left.username === right.username &&
            left.userId === right.userId &&
            left.organizationId === right.organizationId &&
            left.credentialId === right.credentialId
        );
    }

    // Starts after the URI's cursor so a resuming client misses nothing, else after page one
    private static async baselineCursor(
        reader: Pick<EventReader, 'poll'>,
        uri: string
    ): Promise<string> {
        return parseMcpEventUri(uri).cursor ?? (await reader.poll(uri)).cursor;
    }

    // What the body is, or a 400 that says why it is not one JSON-RPC message.
    private static readMessageKind(
        res: express.Response,
        message: McpMessage
    ): McpMessageKind | undefined {
        try {
            return classifyMcpMessage(message);
        } catch (error) {
            res.status(400).json(errorResponse(requestIdOf(message), error));
            return undefined;
        }
    }

    /** The revision a request speaks, or the 400 for missing _meta or disagreeing headers */
    private static readProtocolOrRefuse(
        req: express.Request,
        res: express.Response,
        message: McpMessage
    ): RequestProtocol | undefined {
        try {
            const protocol = readRequestProtocol(
                message,
                req.get('mcp-protocol-version') ?? undefined
            );
            if (protocol.era === 'stateless') {
                assertMirroredHeaders(message, {
                    method: req.get('mcp-method') ?? undefined,
                    name: req.get('mcp-name') ?? undefined
                });
            }
            return protocol;
        } catch (error) {
            res.status(400).json(
                errorResponse(requestIdOf(message), error, 'stateless')
            );
            return undefined;
        }
    }

    // 2026-07-28 has no client notifications over HTTP and forbids client responses
    private static answerStatelessNonRequest(
        res: express.Response,
        kind: Exclude<McpMessageKind, 'request'>
    ): void {
        if (kind === 'notification') {
            res.status(202).end();
            return;
        }
        res.status(400).json(
            errorResponse(
                undefined,
                new McpError(
                    'invalid_request',
                    'A stateless client sends requests only; nothing here asked it a question',
                    {retryable: false}
                ),
                'stateless'
            )
        );
    }

    // Only fm://events is subscribable; other URIs are omitted from the ack, not silently dead
    private static readListenUris(notifications: unknown): string[] {
        if (
            typeof notifications !== 'object' ||
            notifications === null ||
            Array.isArray(notifications)
        ) {
            throw new McpError(
                'invalid_params',
                'subscriptions/listen needs a notifications object'
            );
        }
        const requested = (notifications as {resourceSubscriptions?: unknown})
            .resourceSubscriptions;
        if (requested === undefined) return [];
        if (
            !Array.isArray(requested) ||
            !requested.every((uri) => typeof uri === 'string')
        ) {
            throw new McpError(
                'invalid_params',
                'resourceSubscriptions must be a list of resource URIs'
            );
        }
        const uris = [...new Set(requested as string[])].filter(isMcpEventUri);
        if (uris.length > MCP_EVENT_STREAM_LIMITS.maxSubscriptions) {
            throw new McpError(
                'invalid_params',
                `A listen stream follows at most ${MCP_EVENT_STREAM_LIMITS.maxSubscriptions} resources`
            );
        }
        return uris;
    }

    // Records checked subscriptions under the new stream and claims its reader; failure deletes it
    private static async claimListenStream(
        sessionId: string,
        principal: McpStreamPrincipal,
        subscriptions: {uri: string; cursor: string}[],
        uris: string[]
    ): Promise<ListenStream> {
        try {
            for (const subscription of subscriptions) {
                await mcpEventStreams.subscribe(
                    sessionId,
                    principal,
                    subscription
                );
            }
            const readerOwner = randomUUID();
            if (
                !(await mcpEventStreams.acquireReader(
                    sessionId,
                    principal,
                    readerOwner
                ))
            ) {
                throw streamUnavailable(
                    'The event stream could not be claimed'
                );
            }
            return {sessionId, readerOwner, uris};
        } catch (error) {
            await mcpEventStreams.deleteSession(sessionId, principal);
            throw error;
        }
    }
}
