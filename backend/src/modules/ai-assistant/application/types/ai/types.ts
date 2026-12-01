// Agent call identity, in a leaf module so the operate flow and approval store avoid a cycle

/** Who the agent is acting as. Keys the audit trail and standing approvals. */
export interface OperateCaller {
    username: string;
    userId?: string;
    credentialId?: string;
    organizationId: string | null;
}
