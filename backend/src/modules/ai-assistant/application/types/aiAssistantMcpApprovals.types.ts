import type {
    McpStandingApprovalRecord,
    McpStandingApprovalScope
} from '@platform/redis/ports';

/** One action of one person that a remembered yes may cover. */
export interface StandingApprovalTarget {
    id: string;
    key: string;
    organizationId: string;
    userId: string;
    username: string;
    method: string;
    subject: string;
}

export type StandingApproval = McpStandingApprovalRecord;

export type StandingApprovalScope = McpStandingApprovalScope;
