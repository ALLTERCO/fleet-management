import {isTrustedBrowserRequest} from '../../../../../platform/web/services/webRequestOrigin.service';
import {isNodeRedPath} from '../../../../../platform/web/utils/webNodeRedPath.util';
import {isSafeMethod} from '../../../../../platform/web/utils/webRequestOrigin.util';

import type express from 'express';

type AuthTokenRequest = Pick<
    express.Request,
    'cookies' | 'headers' | 'path' | 'method' | 'socket'
>;

export function selectHttpAuthToken(req: AuthTokenRequest): string {
    if (typeof req.headers.authorization === 'string') {
        const authHeader = req.headers.authorization;
        if (authHeader.includes(' ')) return authHeader.split(' ').at(-1)!;
        return '';
    }

    // Editor browsers authenticate with the editor session cookie, which is
    // not a Fleet Manager token; no cookie may stand in for one there.
    if (isNodeRedPath(req.path)) return '';

    const cookieToken: string = req.cookies.token || '';
    // A cookie rides along on any browser request, so a write needs proof it
    // came from this page. A Bearer header never rides along, so it is exempt.
    if (
        cookieToken &&
        !isSafeMethod(req.method) &&
        !isTrustedBrowserRequest(req)
    ) {
        return '';
    }
    return cookieToken;
}
