import {type WriteSummary} from '../types/aiAssistantAutomationWriteSummary.types';
import {
    automationApprovalBinding,
    isAutomationWrite
} from './aiAssistantMcpGovernance.util';
import {isCredentialMethod} from './aiAssistantMcpGovernanceAi.util';

// Permanent only for reversible writes that are not automations or credentials
export function longestRemember(
    method: string,
    summary: WriteSummary
): 'ttl' | 'forever' {
    return summary.reversible &&
        automationApprovalBinding(method) === undefined &&
        !isCredentialMethod(method)
        ? 'forever'
        : 'ttl';
}

// Why a human is asked, in the words the agent gets back.
export function approvalReason(
    method: string,
    params: Record<string, unknown>
): string {
    if (isCredentialMethod(method)) return 'issues access or admits a device';
    if (isAutomationWrite(method, params)) {
        return 'starts or changes an automation';
    }
    return 'destructive operation';
}
