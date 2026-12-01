import {Injectable} from '@nestjs/common';
import {counter, histogram} from '@platform/observability/services/metrics';
import {getLevel} from '@platform/observability/services/samplers';
import {getLogger} from '@platform/shared/services/logging/logger';

import type {McpReason} from '../../types/aiAssistantMcpErrors.types';
import type {
    McpApprovalChannel,
    McpApprovalOutcome
} from '../../types/aiAssistantMcpMetrics.types';

type McpToolOutcome = 'success' | 'error';

const toolCalls = counter({
    name: 'fm_mcp_tool_calls_total',
    help: 'MCP tool calls by tool and outcome',
    labelNames: ['tool', 'outcome'] as const
});

const toolDuration = histogram({
    name: 'fm_mcp_tool_duration_seconds',
    help: 'MCP tool call wall duration in seconds',
    labelNames: ['tool'] as const,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 120]
});

const denials = counter({
    name: 'fm_mcp_denials_total',
    help: 'MCP requests refused, by stable reason code',
    labelNames: ['reason'] as const
});

const budgetHits = counter({
    name: 'fm_mcp_rate_budget_exceeded_total',
    help: 'MCP calls refused by the per-user read or write budget',
    labelNames: ['kind'] as const
});

const approvals = counter({
    name: 'fm_mcp_approvals_total',
    help: 'MCP human approvals by outcome and channel',
    labelNames: ['outcome', 'channel'] as const
});

// Cap well above the real tool list; unchecked names fold into 'other' not new series
const MAX_TOOL_LABELS = 64;
const TOOL_LABEL = /^[a-z][a-z0-9_]{0,63}$/;

/** Counts finished MCP tool calls under a bounded set of tool labels. */
interface McpToolCallRecorder {
    recordMcpToolCall(
        tool: string,
        outcome: McpToolOutcome,
        durationMs: number
    ): void;
}

@Injectable()
export class McpMetrics implements McpToolCallRecorder {
    private readonly logger = getLogger('observability');
    private readonly toolLabels = new Set<string>();

    /** One finished tool call. Pass a registered tool name, else 'unknown'. */
    public recordMcpToolCall(
        tool: string,
        outcome: McpToolOutcome,
        durationMs: number
    ): void {
        if (getLevel() < 2) return;
        const label = this.toolLabel(tool);
        toolCalls.inc({tool: label, outcome});
        toolDuration.observe({tool: label}, Math.max(0, durationMs) / 1000);
    }

    private toolLabel(tool: string): string {
        if (this.toolLabels.has(tool)) return tool;
        if (!TOOL_LABEL.test(tool)) return 'unknown';
        if (this.toolLabels.size >= MAX_TOOL_LABELS) {
            this.logger.error(
                'MCP tool label cap reached; counting %s as other',
                tool
            );
            return 'other';
        }
        this.toolLabels.add(tool);
        return tool;
    }
}

export function recordMcpDenial(reason: McpReason): void {
    if (getLevel() < 2) return;
    denials.inc({reason});
}

export function recordMcpRateBudgetHit(kind: 'read' | 'write'): void {
    if (getLevel() < 2) return;
    budgetHits.inc({kind});
}

export function recordMcpApproval(
    outcome: McpApprovalOutcome,
    channel: McpApprovalChannel
): void {
    if (getLevel() < 2) return;
    approvals.inc({outcome, channel});
}
