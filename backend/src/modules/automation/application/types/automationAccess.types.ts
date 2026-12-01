/** What the rule needs to know about the caller. */
export interface AutomationPrincipal {
    authenticated: boolean;
    /** A credential boundary must not inherit its user's administrator shortcuts. */
    hasCredentialBoundary: boolean;
    credentialCoversTenant?: boolean;
    isAdmin: boolean;
    /** A Deny on automation:update in the caller's shape. Nothing outranks it. */
    denied: boolean;
    /** Coarse permission strings, derived from an identity-provider role. */
    permissions: readonly string[];
    /** Evaluator answer for automation:update; a persona given inside Fleet Manager never appears in `permissions`. */
    policyAllows: boolean;
}
