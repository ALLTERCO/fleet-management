// The facts about a caller that automation's access rule needs.

/** What automation's rule needs to know about the caller. */
export interface AutomationRulesPrincipal {
    authenticated: boolean;
    /** A credential boundary must not inherit its user's administrator shortcuts. */
    hasCredentialBoundary: boolean;
    credentialCoversTenant?: boolean;
    isAdmin: boolean;
    /** A Deny on automation:update in the caller's shape. */
    denied: boolean;
    /** Coarse permission strings, derived from an identity-provider role. */
    permissions: readonly string[];
    /** The policy evaluator's answer for automation:update. */
    policyAllows: boolean;
}
