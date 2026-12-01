import {McpError} from '../types/aiAssistantMcp.error';
import {levelAllowsWrite} from './aiAssistantMcpGovernance.util';

import type {OperateContext} from '../types/aiAssistantAgentOperate.types';

export function assertNotCancelled(ctx: OperateContext): void {
    if (ctx.signal?.aborted) {
        throw new McpError('cancelled', 'The client cancelled this request', {
            retryable: false
        });
    }
}

export function assertWritable(ctx: OperateContext): void {
    if (!levelAllowsWrite(ctx.level)) {
        throw new McpError(
            'read_only_mode',
            'MCP is read-only at this level; write tools are disabled',
            {tool: 'fm_write'}
        );
    }
}
