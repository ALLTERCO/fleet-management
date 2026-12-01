import {McpError} from '../types/aiAssistantMcp.error';
import {streamUnavailable} from './aiAssistantMcpRoutes.util';

import type {EventFollowEnd} from '../types/aiAssistantMcpEventFollow.types';

// Why a listen stream ended: client close is silent, a stopping server sends the result
export const LISTEN_END_ERRORS: Readonly<
    Record<Exclude<EventFollowEnd, 'closed' | 'failed'>, () => McpError>
> = {
    credential: () =>
        new McpError(
            'not_authenticated',
            'The credential no longer admits this subscription',
            {retryable: false}
        ),
    policy: () =>
        new McpError('mcp_disabled', 'MCP is disabled for this organization', {
            retryable: false
        }),
    lease: () => streamUnavailable('The event stream was lost; listen again')
};
