import {NODE_RED_WRONG_ORGANIZATION} from './automationOrgLock.util';

import type {user_t} from '@platform/rpc/types';
import type {OpenedEditorSession} from '../types/automationEditorSession.types';
import type {NodeRedEditorIdentity} from '../types/automationEditorUserToken.types';

export function callerOrg(user: user_t | undefined): string {
    const org = user?.organizationId;
    if (!org) throw new Error('Node-RED caller has no organization');
    return org;
}

// Requests are org-scoped for upstream tenant isolation; no org = no access.
export function hasCallerOrg(user: user_t | undefined): boolean {
    return Boolean(user?.organizationId);
}

export function editorIdentity(user: user_t): NodeRedEditorIdentity {
    return {
        username: user.username,
        ...(user.displayName ? {displayName: user.displayName} : {})
    };
}

// Stable codes so the UI can show a clear sentence instead of a blank page.
export const PROXY_ERRORS = {
    unavailable: {
        status: 502,
        code: 'node_red_unavailable',
        error: 'Node-RED is unavailable. It may be stopped or still starting.'
    },
    wrongOrganization: {
        status: 403,
        code: NODE_RED_WRONG_ORGANIZATION,
        error: 'This Node-RED belongs to another organization.'
    },
    secretMissing: {
        status: 500,
        code: 'node_red_misconfigured',
        error: 'Node-RED proxy secret is not configured'
    },
    badPath: {
        status: 400,
        code: 'node_red_bad_path',
        error: 'Invalid Node-RED proxy path'
    },
    sessionExpired: {
        status: 401,
        code: 'node_red_session_expired',
        error: 'The Node-RED editor session has ended. Reopen the editor.'
    },
    permissionRequired: {
        status: 403,
        code: 'node_red_permission_required',
        error: 'Node-RED permission required'
    },
    organizationRequired: {
        status: 403,
        code: 'node_red_organization_required',
        error: 'Node-RED organization required'
    },
    signInRequired: {
        status: 401,
        code: 'node_red_sign_in_required',
        error: 'Missing Fleet Manager token'
    },
    originNotAllowed: {
        status: 403,
        code: 'node_red_origin_not_allowed',
        error: 'This request did not come from the Fleet Manager page.'
    },
    sessionUnavailable: {
        status: 503,
        code: 'node_red_session_unavailable',
        error: 'The Node-RED editor session could not be checked. Try again.'
    }
} as const;

// Whole seconds, rounded up: the cookie may outlive the session, never the reverse.
export function cookieMaxAgeMs(session: OpenedEditorSession): number {
    return Math.ceil((session.expiresAt - Date.now()) / 1000) * 1000;
}

export function parseCookies(
    header: string | undefined
): Record<string, string> {
    const out: Record<string, string> = {};
    if (!header) return out;
    for (const part of header.split(';')) {
        const idx = part.indexOf('=');
        if (idx <= 0) continue;
        const key = part.slice(0, idx).trim();
        const value = part.slice(idx + 1).trim();
        if (!key) continue;
        try {
            out[key] = decodeURIComponent(value);
        } catch {
            out[key] = value;
        }
    }
    return out;
}

export function filterNodeRedUpgradeResponseHeaders(
    rawHeaders: string
): string {
    const lines = rawHeaders.split('\r\n');
    const filtered = lines.filter((line, index) => {
        if (index === 0) return true;
        const colon = line.indexOf(':');
        if (colon <= 0) return true;
        return line.slice(0, colon).trim().toLowerCase() !== 'set-cookie';
    });
    return `${filtered.join('\r\n')}\r\n\r\n`;
}
