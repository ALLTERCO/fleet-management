// Curated read tools whose input schema comes from the catalog, since hand copies drifted

import {Inject, Injectable} from '@nestjs/common';

import {McpError} from '../../types/aiAssistantMcp.error.js';
import {pagesByOffset} from '../../utils/ai/aiAssistantMcpPolicy.util.js';
import {LIVE_TOOLS} from '../../utils/aiAssistantLiveTools.util';
import {assertToolInput} from '../../utils/aiAssistantMcpToolInput.util.js';
import {McpPolicy} from './mcpPolicy.js';
import {buildReadEnvelope} from './readEnvelope.js';

import type {JsonSchema} from '@contracts/_schema.js';
import type {RpcExecutor} from '../../types/aiAssistantLiveTools.types';
import type {LiveTool} from '../../types/aiAssistantLiveToolsAi.types';

/** What the MCP server needs from the curated live tools. */
interface LiveToolRunner {
    liveToolDefinitions(): {name: string; inputSchema: JsonSchema}[];
    callLiveTool(
        name: string,
        args: Record<string, unknown>,
        execute: RpcExecutor
    ): Promise<{structuredContent: Record<string, unknown>}>;
}

@Injectable()
export class LiveTools implements LiveToolRunner {
    // Token named: the stdio script runs via tsx, which emits no constructor param types
    public constructor(@Inject(McpPolicy) private readonly policy: McpPolicy) {}

    public liveToolDefinitions() {
        return LIVE_TOOLS.map((tool) => ({
            name: tool.name,
            title: tool.title,
            description: tool.description,
            inputSchema: this.schemaFor(tool),
            annotations: {readOnlyHint: true}
        }));
    }

    public async callLiveTool(
        name: string,
        args: Record<string, unknown>,
        execute: RpcExecutor
    ) {
        const tool = LIVE_TOOLS.find((entry) => entry.name === name);
        if (!tool) {
            throw new McpError('unknown_tool', `Unknown live tool: ${name}`, {
                tool: name
            });
        }
        // Reject what the RPC would reject, with a reason the agent can act on
        assertToolInput(
            {name: tool.name, inputSchema: this.schemaFor(tool)},
            args
        );
        const entry = this.policy.catalogEntry(tool.rpcMethod);
        const result = await execute(tool.rpcMethod, args);
        // Same envelope as fm_read: redacted, row and byte capped, with paging so a cursor exists
        const envelope = buildReadEnvelope(tool.rpcMethod, result, {
            offset: Math.max(0, Number(args.offset) || 0),
            pageable: pagesByOffset(entry.paramsSchema)
        });
        return {
            content: [{type: 'text', text: JSON.stringify(envelope)}],
            structuredContent: envelope as unknown as Record<string, unknown>
        };
    }

    /** The RPC's own parameter schema — the single source of truth for both. */
    private schemaFor(tool: LiveTool): JsonSchema {
        const schema = this.policy.catalogEntry(tool.rpcMethod).paramsSchema;
        if (schema && typeof schema === 'object') {
            return schema as JsonSchema;
        }
        return {type: 'object', properties: {}};
    }
}
