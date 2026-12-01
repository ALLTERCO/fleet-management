// Sender contract of the energy query handlers, shared by energy and the modules that call them.

/** Structural subset of `CommandSender` Energy.Query needs, so tests pass a plain object */
export interface SenderCapabilities {
    canCrossOrganizations?(): boolean;
    getAllowedIdsForComponent(component: string): Array<string | number> | null;
    filterAccessibleDevices(ids: string[]): Promise<Set<string>>;
    /** Org scope for group-keyed queries; required with `groupId` since groups are org-scoped */
    getOrganizationId(): string | undefined;
    /** Owner identity for export-bind. Undefined for unauthenticated paths. */
    getUserId?(): string | undefined;
    /** Required only when Energy.Query requests authoritative pricing. */
    hasCrudPermission?(component: 'reports', operation: 'read'): boolean;
}
