export interface AcceptExternalIdsInput {
    organizationId: string;
    externalIds: string[];
    groupId?: number;
    username?: string;
}
