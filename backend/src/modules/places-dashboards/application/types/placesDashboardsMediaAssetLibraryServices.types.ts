export interface MediaAssetUser {
    organizationId?: string;
    tenantPinned?: boolean;
    group?: string;
    roles?: readonly string[];
    isPlatformAdmin?: boolean;
}
