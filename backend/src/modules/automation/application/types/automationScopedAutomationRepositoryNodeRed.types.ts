import {callMethod} from '@platform/database/PostgresProvider';

import type {ScopedAutomationRecord} from '@contracts/scopedautomation';
import type {JobAuthority} from '@modules/organization/public/types/organization.types';

export interface ScopedAutomationRow {
    id: string;
    name: string;
    device_ids: string[];
    schedule_json: ScopedAutomationRecord['schedule'];
    method: string;
    params_json: Record<string, unknown>;
    deployment_state: 'draft' | 'active' | 'revoked';
    execution_state: 'idle' | 'unknown';
    revision: number | string;
    flow_id: string | null;
    authority_json?: Extract<JobAuthority, {kind: 'user'}>;
    created_at: Date | string;
    updated_at: Date | string;
}

export type CallDb = typeof callMethod;
