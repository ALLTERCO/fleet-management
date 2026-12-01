import {toIso} from '@platform/rpc/utils/pgRows';

import type {
    DashboardActivityEntry,
    DashboardActivityKind
} from '../types/placesDashboardsDashboardActivityStore.types';
import type {ActivityRow} from '../types/placesDashboardsDashboardActivityStoreServices.types';

export function rowToEntry(row: ActivityRow): DashboardActivityEntry {
    return {
        id: Number(row.id),
        dashboardId: Number(row.dashboard_id),
        organizationId: row.organization_id,
        actorUserId: row.actor_user_id,
        eventKind: row.event_kind as DashboardActivityKind,
        detail: readObject(row.detail),
        occurredAt: toIso(row.occurred_at) ?? ''
    };
}

function readObject(value: unknown): Record<string, unknown> {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
        return value as Record<string, unknown>;
    }
    return {};
}
