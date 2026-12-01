import {runUntilClosed} from '../../../../../platform/shared/services/logScope';
import {buildSender} from '../../../../../platform/web/utils/webSenderFromRequest.util';
import {logScopeForSender} from '../authz/crossOrg';

import type express from 'express';

// After authentication: the lines a request writes belong to its user's tenant
// until the connection closes. Whether the user crosses tenants is the
// sender's rule, the same one an RPC uses. A visitor has no tenant.
export function httpTenantLogScope(): express.RequestHandler {
    return (req, res, next) => {
        const scope = req.user
            ? (logScopeForSender(buildSender(req.user)) ?? null)
            : null;
        runUntilClosed(scope, res, () => next());
    };
}
