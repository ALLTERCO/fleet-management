// The ai-assistant classes the app boot resolves from the Nest context.

import {MCP_APPROVAL_RPC} from '../../modules/ai-assistant/ai-assistant.module';

export {JournalDebugRefresh} from '../../modules/ai-assistant/application/services/ai/aiAssistantJournalDebugRefresh.service';
export {McpOperationRecovery} from '../../modules/ai-assistant/application/services/ai/operationRecovery';

/** The RPC namespaces ai-assistant registers at their own place in the boot order. */
export const AI_ASSISTANT_RPC_NAMESPACES = {
    mcpApproval: MCP_APPROVAL_RPC.namespace
} as const;
