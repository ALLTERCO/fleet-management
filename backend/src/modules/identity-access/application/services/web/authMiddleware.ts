import {incrementLabeledCounter} from '../../../../../platform/observability/Observability';
import {METRICS_FORBIDDEN_CODE} from '../../../../../platform/web/utils/webMetricsAuth.util';
import {
    buildSender,
    senderFromUser
} from '../../../../../platform/web/utils/webSenderFromRequest.util';
import {AuthContextRejectedError} from '../../types/identityAccessAuthContextRejectedError.types';
import {
    canPerformComponentOperationAsync,
    isComponentPermissionAllowed
} from '../../utils/authz/evaluator';
import {isObsAuthToken} from '../authn/UserTokenAuthService';
import {authzAction, authzResourceType} from '../authz/actionMap';
import {canReadServerHealth} from '../authz/crossOrg';
import {
    canCrossOrganizationBoundary,
    canUsePlatformAdmin,
    canUseTenantAdmin,
    canViewAuditLog
} from '../authz/evaluator/policies';
import {UNAUTHORIZED_USER} from '../user';

import type express from 'express';
import type {Caller} from '../../../../../platform/rpc/Caller';
import type {AuthFailure} from '../../../../../platform/rpc/types';
import type {
    ComponentName,
    CrudOperation
} from '../../../../../types/api/permissions';

function senderFor(user: express.Request['user']): Caller | undefined {
    if (!user) return undefined;
    return buildSender(user);
}

function userIsAdmin(user: express.Request['user']): boolean {
    const sender = senderFor(user);
    return sender ? canUseTenantAdmin(sender) : false;
}

function userIsPlatformAdmin(user: express.Request['user']): boolean {
    const sender = senderFor(user);
    return sender ? canUsePlatformAdmin(sender) : false;
}

function userCanCrossOrganizations(user: express.Request['user']): boolean {
    const sender = senderFor(user);
    return sender ? canCrossOrganizationBoundary(sender) : false;
}

type AuthCheck = 'ok' | 'no_token' | 'unauthorized_user';

function checkAuth(req: express.Request): AuthCheck {
    if (!req.token) return 'no_token';
    if (!req.user || req.user.username === UNAUTHORIZED_USER.username) {
        return 'unauthorized_user';
    }
    return 'ok';
}

// A navigation: Sec-Fetch says so, or — when a proxy strips it — a GET for HTML.
function wantsHtmlResponse(req: express.Request): boolean {
    if (req.get('sec-fetch-dest') === 'document') return true;
    if (req.get('sec-fetch-mode') === 'navigate') return true;
    return req.method === 'GET' && acceptsHtml(req);
}

function acceptsHtml(req: express.Request): boolean {
    return (req.get('accept') ?? '').includes('text/html');
}

interface ForbiddenBody {
    error: {code: number; message: string};
    code?: 'AUTH_ORG_MISMATCH';
}

// A wrong-organisation token carries a stable code so the tenant UI can name
// the reason instead of bouncing the person back to /login.
function forbiddenBody(req: express.Request): ForbiddenBody {
    const body: ForbiddenBody = {
        error: {code: -32000, message: 'Forbidden'}
    };
    if (req.authFailure === 'org_mismatch') body.code = 'AUTH_ORG_MISMATCH';
    return body;
}

/** The reason recorded when resolving a presented token threw. */
export function authFailureFor(error: unknown): AuthFailure {
    return error instanceof AuthContextRejectedError
        ? error.reason
        : 'unavailable';
}

export function isLoggedIn(
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
) {
    const result = checkAuth(req);
    if (
        result === 'no_token' ||
        (result === 'unauthorized_user' && req.authFailure !== 'org_mismatch')
    ) {
        res.status(401).json({error: {code: -32000, message: 'Unauthorized'}});
        return;
    }
    if (result === 'unauthorized_user') {
        res.status(403).json(forbiddenBody(req));
        return;
    }
    next();
}

// Browser-aware variant: same auth contract as isLoggedIn, but a 302
// to the SPA root replaces the JSON response when the caller is a top-
// level browser navigation. Lets routes that serve HTML directly (e.g.
// /api/docs) bounce through OIDC and return to the originally-requested
// path. The SPA reads `?returnTo=...` and passes it through the OIDC
// `state.to` parameter so the callback resumes there.
export function isLoggedInOrRedirect(
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
) {
    if (checkAuth(req) === 'ok') {
        next();
        return;
    }
    if (wantsHtmlResponse(req)) {
        const dest = `/?returnTo=${encodeURIComponent(req.originalUrl)}`;
        res.redirect(302, dest);
        return;
    }
    isLoggedIn(req, res, next);
}

// FM_OBS_AUTH_TOKEN bearer (constant-time compare), or a session that may read server health.
export function requireObsAuth(
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
) {
    if (matchesObsBearerToken(req)) return next();
    isLoggedIn(req, res, () => {
        const sender = senderFor(req.user);
        if (sender && canReadServerHealth(sender)) return next();
        incrementLabeledCounter('metrics_denied_total', {
            reason: 'not_platform_admin'
        });
        res.status(403).json({
            error: {code: -32000, message: 'Forbidden'},
            code: METRICS_FORBIDDEN_CODE
        });
    });
}

function matchesObsBearerToken(req: express.Request): boolean {
    const match = /^Bearer\s+(.+)$/i.exec(req.get('authorization') ?? '');
    return match !== null && isObsAuthToken(match[1]);
}

export function isNotDefaultUser(
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
) {
    if (req.user && req.user.username === UNAUTHORIZED_USER.username) {
        res.status(403).end();
        return;
    }
    next();
}

export function requiresAdmin(
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
) {
    if (
        !req.user ||
        req.user.username === UNAUTHORIZED_USER.username ||
        !userIsAdmin(req.user)
    ) {
        res.status(403).end();
        return;
    }
    next();
}

// HTTP side of the System.Health and diagnostics RPC gate.
export function requiresServerHealth(
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
) {
    const sender =
        req.user && req.user.username !== UNAUTHORIZED_USER.username
            ? senderFor(req.user)
            : undefined;
    if (!sender || !canReadServerHealth(sender)) {
        res.status(403).end();
        return;
    }
    next();
}

// HTTP equivalent of the provider-support cross-organization policy.
export function requiresPlatformAdmin(
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
) {
    if (
        !req.user ||
        req.user.username === UNAUTHORIZED_USER.username ||
        !userCanCrossOrganizations(req.user)
    ) {
        res.status(403).end();
        return;
    }
    next();
}

// One rule for the audit page and the export download.
function userCanViewAuditLog(user: express.Request['user']): boolean {
    const sender = senderFor(user);
    if (!sender || sender.hasCredentialBoundary()) return false;
    return canViewAuditLog(sender);
}

export function requiresAuditView(
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
) {
    if (!req.user || req.user.username === UNAUTHORIZED_USER.username) {
        res.status(403).end();
        return;
    }
    if (!userCanViewAuditLog(req.user)) {
        res.status(403).end();
        return;
    }
    next();
}

const GRAFANA_READ = {
    action: authzAction('grafana', 'read'),
    resourceType: authzResourceType('grafana')
};

function userCanAccessGrafana(user: express.Request['user']): boolean {
    const sender = senderFor(user);
    if (!sender || sender.hasCredentialBoundary()) return false;
    // A Deny on Grafana wins over the admin shortcut and any grant.
    if (sender.deniesAction(GRAFANA_READ, 'any')) return false;
    if (canUseTenantAdmin(sender)) return true;
    return sender.allowsAction('grafana:read', 'grafana');
}

// Per-user lock on /grafana/*. Without this, isLoggedIn would let every
// authenticated user reach Grafana — OSS Grafana has no notion of
// "user is not allowed Grafana at all" so the gate must live here.
export function requireGrafanaPermission(
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
) {
    if (!req.user || req.user.username === UNAUTHORIZED_USER.username) {
        res.status(403).end();
        return;
    }
    if (!userCanAccessGrafana(req.user)) {
        res.status(403).json({error: 'Grafana access required'});
        return;
    }
    next();
}

// V2-aware HTTP gate. Builds a CommandSender so the resolver honors
// credentialBoundary (scoped PAT) the same way @CrudPermission does.
// Grants when the sender holds ANY of the listed permissions (OR).
export function requiresAnyPermission(...required: string[]) {
    return async (
        req: express.Request,
        res: express.Response,
        next: express.NextFunction
    ) => {
        const user = req.user;
        if (!user || user.username === UNAUTHORIZED_USER.username) {
            res.status(403).end();
            return;
        }
        try {
            const sender = await senderFromUser(user);
            for (const spec of required) {
                const colon = spec.indexOf(':');
                if (colon <= 0) continue;
                const component = spec.slice(0, colon) as ComponentName;
                const operation = spec.slice(colon + 1) as CrudOperation;
                const decision = await canPerformComponentOperationAsync(
                    sender,
                    component,
                    operation
                );
                if (isComponentPermissionAllowed(decision)) {
                    next();
                    return;
                }
            }
            res.status(403).end();
        } catch {
            res.status(403).end();
        }
    };
}

// Exposed for routes that need ad-hoc additive role checks.
export {
    userCanAccessGrafana,
    userCanCrossOrganizations,
    userCanViewAuditLog,
    userIsAdmin,
    userIsPlatformAdmin
};
