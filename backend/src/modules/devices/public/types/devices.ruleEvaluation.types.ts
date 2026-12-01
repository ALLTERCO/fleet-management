// The request devices sends when an organization's alert rules must be
// re-checked (access scope changed, startup). Alerts-notifications reads it.

/** Why the organization's rules are re-checked. */
export type OrganizationRuleEvaluationReason = 'scope_changed' | 'startup';

/** One request to re-check an organization's alert rules. */
export interface OrganizationRuleEvaluationRequest {
    organizationId: string;
    reason: OrganizationRuleEvaluationReason;
    /** Devices whose access changed. Absent means re-check the whole org. */
    externalIds?: readonly string[];
}
