import {callMethod} from '@platform/database/PostgresProvider';

import type {
    ScopedAutomationInvocationClaim,
    ScopedAutomationInvocationResult
} from './automationScopedAutomationInvocationRepository.types';
import type {ScopedAutomationExecution} from './automationScopedAutomationRepository.types';

export interface InvocationRow {
    status: ScopedAutomationInvocationClaim['status'];
    automation_json: AutomationJson | null;
    result_json: ScopedAutomationInvocationResult | null;
}

export interface AutomationJson {
    id: string;
    name: string;
    device_ids: string[];
    schedule_json: ScopedAutomationExecution['schedule'];
    method: string;
    params_json: Record<string, unknown>;
    deployment_state: 'draft' | 'active' | 'revoked';
    execution_state: 'idle' | 'unknown';
    revision: number | string;
    flow_id: string | null;
    authority_json: ScopedAutomationExecution['authority'];
    created_at: string;
    updated_at: string;
}

export type CallDb = typeof callMethod;
