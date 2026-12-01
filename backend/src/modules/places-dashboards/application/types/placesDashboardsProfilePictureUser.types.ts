export interface PictureActor {
    userId?: string;
    username?: string;
    organizationId?: string | null;
    canCrossOrganizations: boolean;
}
