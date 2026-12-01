import type {ScopedAutomationExecution} from './automationScopedAutomationRepository.types';

export interface ScopedAutomationInvocationResult {
    id: string;
    deviceResults: Array<{deviceId: string; result: unknown}>;
}

export interface ScopedAutomationInvocationIdentity {
    id: string;
    tenantId: string;
    tokenHash: string;
    invocationId: string;
}

export type ScopedAutomationInvocationClaim =
    | {status: 'claimed'; automation: ScopedAutomationExecution}
    | {
          status: 'completed';
          automation: ScopedAutomationExecution;
          result: ScopedAutomationInvocationResult;
      }
    | {status: 'denied'; automation: ScopedAutomationExecution}
    | {status: 'busy'}
    | {status: 'not_found'};
