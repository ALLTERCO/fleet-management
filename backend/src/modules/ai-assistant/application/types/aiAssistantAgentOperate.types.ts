import type {
    McpApprovalRoute,
    McpGrantScope
} from '@modules/audit/public/types/audit.types';
import type {OperateCaller} from './ai/types.js';
import type {RpcExecutor} from './aiAssistantLiveTools.types';
import type {RememberScope} from './aiAssistantMcpElicit.types';
import type {McpLevel} from './aiAssistantMcpGovernance.types';
import type {McpRoleSelection} from './aiAssistantMcpRoles.types';
import type {OperationStore} from './aiAssistantOperationStore.types';

// Asks the human via the client; present only if it declared elicitation, else confirm-token
export type OperateElicit = ((request: {
    message: string;
    method: string;
    destructive: boolean;
    // False for actions no standing approval may cover; the prompt then omits stop-asking
    allowRemember: boolean;
    // Longest stop-asking offered; permanent only if reversible, not an automation or credential
    longestRemember: 'ttl' | 'forever';
}) => Promise<{approved: boolean; remember: RememberScope}>) & {
    // A retry bringing the answer to a question an earlier request asked.
    readonly answersRetry?: boolean;
};

export interface OperateContext {
    execute: RpcExecutor;
    caller: OperateCaller;
    audit: OperateAudit;
    // Effective level (env ceiling ∩ tenant policy); read blocks writes, only full allows sensitive
    level: McpLevel;
    elicit?: OperateElicit;
    operations?: OperationStore;
    /** Which slice the key works in, orthogonal to level; null means unrestricted */
    role?: McpRoleSelection;
    // Aborted when the client cancels the request; no write starts after it.
    signal?: AbortSignal;
}

type OperateAudit = (entry: {
    tool: string;
    method?: string;
    success: boolean;
    errorMessage?: string;
    // prepare ran nothing, execute ran the mutation, so a preview never reads as a change
    phase?: 'prepare' | 'execute';
    // How a write was approved; recorded on the row that runs it.
    approval?: McpApprovalRoute;
    // Set on the one row written when a "stop asking" is granted.
    grant?: McpGrantScope;
}) => Promise<number | null>;
