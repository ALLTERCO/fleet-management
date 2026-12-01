// No FM login (fm-webhook-in checks its per-hook secret); this route limits size and rate, strips our credentials.

import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {getLogger} from '@platform/shared/services/logging/logger';
import {httpRouteLimit} from '@platform/web/services/webRateLimit.service';
import {paramStr} from '@platform/web/utils/webParams.util';
import express from 'express';

import {isValidHookId, searchOf} from '../../../utils/automationHooks.util';
import {nodeRedServerHeaders} from '../../nodeRed/nodeRedFlowClient';
import {
    proxySecretMissing,
    requireProxySecret,
    sendProxyError
} from './nodeRedProxy';

import type {IncomingMessage} from 'node:http';

// Only what the node needs: cookies, Authorization and x-fm-* never leave, except the hook secret.
const FORWARDED_HEADERS = ['content-type', 'x-fm-hook-secret'] as const;

const HOOK_PATH = '/fm-hooks';

// Same default as Node-RED's settings.js httpNodeRoot.
const DEFAULT_NODE_ROOT = '/node-red/api';

/** Reads the body up to `limit` bytes; null when it is larger. */
export function readLimitedBody(
    req: IncomingMessage,
    limit: number
): Promise<Buffer | null> {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        let size = 0;
        req.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > limit) {
                req.removeAllListeners('data');
                req.resume();
                resolve(null);
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => resolve(Buffer.concat(chunks)));
        req.on('error', reject);
    });
}

/** Builds the public Node-RED webhook router that WebRoutes mounts. */
interface AutomationHooksRouterBuilder {
    buildRouter(): express.Router;
}

/** The Node-RED webhook routes; WebRoutes mounts them only when Node-RED is enabled. */
@Injectable()
export class AutomationHooksRoutes implements AutomationHooksRouterBuilder {
    private readonly logger = getLogger('automation-hooks');

    // Inline on purpose: inventory and auth-matrix generators read route calls from source; one per-client limit.
    public buildRouter(): express.Router {
        const hookHandler = this.hookHandler.bind(this);
        const router = express.Router();
        router.get(
            '/:hookId',
            httpRouteLimit(AutomationHooksRoutes.hookLimit()),
            hookHandler
        );
        router.post(
            '/:hookId',
            httpRouteLimit(AutomationHooksRoutes.hookLimit()),
            hookHandler
        );
        router.put(
            '/:hookId',
            httpRouteLimit(AutomationHooksRoutes.hookLimit()),
            hookHandler
        );
        return router;
    }

    // Public on purpose: no login gate. The node checks the per-hook secret.
    private hookHandler(req: express.Request, res: express.Response): void {
        if (!isValidHookId(paramStr(req.params.hookId))) {
            AutomationHooksRoutes.rejectBadHookId(res);
            return;
        }
        this.forwardHook(req, res).catch((error) =>
            this.handleHookFailure({
                res,
                hookId: paramStr(req.params.hookId),
                error
            })
        );
    }

    private async forwardHook(
        req: express.Request,
        res: express.Response
    ): Promise<void> {
        if (proxySecretMissing()) {
            sendProxyError(res, 'secretMissing');
            return;
        }
        const body = await AutomationHooksRoutes.readHookBody(req);
        if (body === null) {
            AutomationHooksRoutes.rejectTooLarge(res);
            return;
        }
        await AutomationHooksRoutes.relayResponse(
            await AutomationHooksRoutes.callNodeRedHook({req, body}),
            res
        );
    }

    // Logs the hook id and reason only; the URL can carry the hook's ?token=.
    private handleHookFailure(input: {
        res: express.Response;
        hookId: string;
        error: unknown;
    }): void {
        const reason =
            input.error instanceof Error ? input.error.name : 'unknown error';
        this.logger.warn(
            'Node-RED webhook %s could not be forwarded: %s',
            input.hookId,
            reason
        );
        sendProxyError(input.res, 'unavailable');
    }

    /** Where Node-RED serves this hook: its http-node root plus /fm-hooks/:id. */
    private static hookTargetUrl(input: {hookId: string; search: string}): URL {
        const target = new URL(tuning.nodeRed.proxyTarget);
        const root =
            target.pathname === '/' ? DEFAULT_NODE_ROOT : target.pathname;
        target.pathname = `${root.replace(/\/+$/, '')}${HOOK_PATH}/${input.hookId}`;
        target.search = input.search;
        return target;
    }

    /** Copies the allowed headers and adds the proxy marker and secret. */
    private static hookForwardHeaders(
        incoming: IncomingMessage['headers']
    ): Record<string, string> {
        const headers: Record<string, string> = {'x-fm-node-red-proxy': '1'};
        for (const name of FORWARDED_HEADERS) {
            const value = incoming[name];
            if (typeof value === 'string') headers[name] = value;
        }
        requireProxySecret();
        return {...headers, ...nodeRedServerHeaders()};
    }

    private static declaredTooLarge(
        req: express.Request,
        limit: number
    ): boolean {
        const declared = Number(req.get('content-length') ?? 0);
        return Number.isFinite(declared) && declared > limit;
    }

    private static async callNodeRedHook(input: {
        req: express.Request;
        body: Buffer | undefined;
    }): Promise<Response> {
        const {req, body} = input;
        const controller = new AbortController();
        const timer = setTimeout(
            () => controller.abort(),
            tuning.nodeRed.proxyTimeoutMs
        );
        try {
            return await fetch(
                AutomationHooksRoutes.hookTargetUrl({
                    hookId: paramStr(req.params.hookId),
                    search: searchOf(req.originalUrl)
                }),
                {
                    method: req.method,
                    headers: AutomationHooksRoutes.hookForwardHeaders(
                        req.headers
                    ),
                    ...(body ? {body: new Uint8Array(body)} : {}),
                    redirect: 'manual',
                    signal: controller.signal
                }
            );
        } finally {
            clearTimeout(timer);
        }
    }

    // A flow picks the reply and this route is public, so the sandbox stops script as Fleet.
    private static async relayResponse(
        upstream: Response,
        res: express.Response
    ): Promise<void> {
        const contentType = upstream.headers.get('content-type');
        if (contentType) res.setHeader('content-type', contentType);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader(
            'Content-Security-Policy',
            "sandbox; default-src 'none'; frame-ancestors 'none'"
        );
        res.status(upstream.status).send(
            Buffer.from(await upstream.arrayBuffer())
        );
    }

    private static rejectBadHookId(res: express.Response): void {
        res.status(400).json({
            error: 'Invalid hook id',
            code: 'invalid_hook_id'
        });
    }

    private static rejectTooLarge(res: express.Response): void {
        res.status(413).json({
            error: 'Webhook body too large',
            code: 'too_large'
        });
    }

    private static async readHookBody(
        req: express.Request
    ): Promise<Buffer | undefined | null> {
        if (req.method === 'GET') return undefined;
        const limit = tuning.nodeRed.hookBodyLimitBytes;
        if (AutomationHooksRoutes.declaredTooLarge(req, limit)) return null;
        return readLimitedBody(req, limit);
    }

    // Read at router build time, like the other tuning-driven routes.
    private static hookLimit() {
        return {
            name: 'automation-hooks',
            capacityPerMin: tuning.nodeRed.hookRateLimitPerMin
        };
    }
}
