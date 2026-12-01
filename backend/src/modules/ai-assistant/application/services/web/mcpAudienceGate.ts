import {mcpCredentialAllowsHttpPath} from '../../utils/aiAssistantMcpGovernance.util';

import type express from 'express';

/** Keeps an MCP-scoped credential on the MCP router; the rule is shared with the WS upgrade */
export function mcpAudienceGate(): express.RequestHandler {
    return (req, res, next) => {
        if (
            mcpCredentialAllowsHttpPath(req.user?.credentialAudience, req.path)
        ) {
            next();
            return;
        }
        res.status(403).json({
            error: 'This credential is restricted to the MCP endpoint'
        });
    };
}
