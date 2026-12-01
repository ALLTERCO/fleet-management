export type DashboardActivityKind =
    | 'created'
    | 'updated'
    | 'shared'
    | 'unshared'
    | 'cloned'
    | 'pinned'
    | 'unpinned'
    | 'owner_changed'
    | 'item_added'
    | 'item_removed';

export interface DashboardActivityEntry {
    id: number;
    dashboardId: number;
    organizationId: string;
    actorUserId: string | null;
    eventKind: DashboardActivityKind;
    detail: Record<string, unknown>;
    occurredAt: string;
}
