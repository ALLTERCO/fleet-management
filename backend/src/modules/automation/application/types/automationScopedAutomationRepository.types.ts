import type {ScopedAutomationRecord} from '@contracts/scopedautomation';
import type {JobAuthority} from '@modules/organization/public/types/organization.types';

export interface ScopedAutomationPrincipal {
    tenantId: string;
    userId: string;
    credentialId: string | null;
}

export interface ScopedAutomationExecution extends ScopedAutomationRecord {
    authority: Extract<JobAuthority, {kind: 'user'}>;
}
