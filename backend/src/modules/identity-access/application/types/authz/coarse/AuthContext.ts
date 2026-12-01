// isPlatformAdmin === user holds the platform-admin Zitadel role
// (default IAM_OWNER) in the configured platform org.
export interface AuthContext {
    userId: string;
    authOrgId: string;
    effectiveOrgId: string;
    isPlatformAdmin: boolean;
    tenantPinned: boolean;
}
