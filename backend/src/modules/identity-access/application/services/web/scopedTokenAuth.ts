// Express middleware: recognize Bearer scoped tokens on the /rpc routes.
// Runs before isLoggedIn — if the method accepts a scoped token and the
// presented Bearer consumes successfully, req.user is swapped for a
// synthetic user pinned to the token's org.

import {Injectable} from '@nestjs/common';

import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {
    refundScopedTokenAttempt,
    tryScopedTokenAttempt
} from '../../../../../platform/web/services/webRateLimit.service';
import {ScopedTokenAccess, userForScopedToken} from '../auth/scopedTokenAccess';
import {consumeScopedToken} from '../auth/scopedTokenRepo';
import {UNAUTHORIZED_USER} from '../user';

import type express from 'express';

const BEARER_RE = /^Bearer\s+(.+)$/i;

export function extractBearerToken(
    authorization: string | undefined
): string | undefined {
    if (!authorization) return undefined;
    const match = BEARER_RE.exec(authorization);
    if (!match) return undefined;
    const token = match[1].trim();
    return token.length > 0 ? token : undefined;
}

export function methodFromRequest(req: express.Request): string | undefined {
    const fromPath =
        typeof req.params?.method === 'string' ? req.params.method : '';
    if (fromPath) return fromPath;
    const body = req.body as unknown;
    if (body && typeof body === 'object' && 'method' in body) {
        const candidate = (body as {method?: unknown}).method;
        if (typeof candidate === 'string' && candidate.length > 0)
            return candidate;
    }
    return undefined;
}

function isUnauthenticated(req: express.Request): boolean {
    return !req.user || req.user.username === UNAUTHORIZED_USER.username;
}

/** What the web start takes for the rpc token auth step. */
interface RpcTokenAuthStep {
    readonly middleware: express.RequestHandler;
}

/** Bearer scoped token auth for the /rpc routes; the app boot hands it to the web start. */
@Injectable()
export class ScopedTokenAuth implements RpcTokenAuthStep {
    private readonly logger = getLogger('scopedTokenAuth');

    constructor(private readonly scopedTokenAccess: ScopedTokenAccess) {}

    /** The Express middleware; an arrow property, so Express may call it unbound. */
    public readonly middleware = (
        req: express.Request,
        res: express.Response,
        next: express.NextFunction
    ): void => {
        this.handleScopedTokenAuth(req, res).then((handled) => {
            if (!handled) next();
        }, next);
    };

    private async handleScopedTokenAuth(
        req: express.Request,
        res: express.Response
    ): Promise<boolean> {
        if (!isUnauthenticated(req)) return false;
        const token = extractBearerToken(req.get('authorization'));
        if (!token) return false;
        const method = methodFromRequest(req);
        if (!method) return false;
        const purpose = this.scopedTokenAccess.purposeOf(method);
        if (!purpose) return false;

        // Refund on success so only failed floods drain the per-IP bucket.
        const ip = clientIpOrUnknown(req);
        if (!tryScopedTokenAttempt(ip)) {
            respondRateLimited(res);
            return true;
        }
        const actor = `bearer:${ip}`;
        const row = await this.tryConsumeScopedToken(token, purpose, actor);
        if (!row) {
            respondUnauthorized(res);
            return true;
        }
        refundScopedTokenAttempt(ip);
        req.user = userForScopedToken(row);
        return false;
    }

    private async tryConsumeScopedToken(
        token: string,
        purpose: string,
        actor: string
    ) {
        try {
            return await consumeScopedToken(token, purpose, actor);
        } catch (err) {
            this.logger.warn(
                'scoped token consume failed purpose=%s',
                purpose,
                {err}
            );
            return null;
        }
    }
}

function clientIpOrUnknown(req: express.Request): string {
    const ip = (req.ip ?? '').trim();
    return ip.length > 0 ? ip : 'unknown';
}

function respondUnauthorized(res: express.Response): void {
    res.status(401)
        .json({error: {code: -32000, message: 'Unauthorized'}})
        .end();
}

function respondRateLimited(res: express.Response): void {
    res.status(429)
        .json({error: 'Too Many Requests', route: 'rpc-scoped-token'})
        .end();
}
