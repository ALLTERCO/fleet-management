// Maps row shape to camelCase types; writes are fire-and-forget, reads return the list

import {callMethod} from '@platform/database/PostgresProvider';

import {rowToEntry} from '../utils/placesDashboardsDashboardActivityStore.util';

import type {DashboardActivityEntry} from '../types/placesDashboardsDashboardActivityStore.types';
import type {
    ActivityRow,
    AppendDashboardSharingActivityInput,
    AppendInput,
    ListInput
} from '../types/placesDashboardsDashboardActivityStoreServices.types';

// Returns nothing; failures surface as thrown DB errors (constraint, missing FK)
export async function appendActivity(input: AppendInput): Promise<void> {
    await callMethod('ui.fn_dashboard_activity_append', {
        p_dashboard_id: input.dashboardId,
        p_organization_id: input.organizationId,
        p_actor_user_id: input.actorUserId,
        p_event_kind: input.eventKind,
        p_detail: input.detail ?? {}
    });
}

/** The assignment scope is the single source of dashboard ids; no second lookup needed */
export async function appendDashboardSharingActivity(
    input: AppendDashboardSharingActivityInput
): Promise<void> {
    const dashboardIds = [
        ...new Set(
            (input.scope.dashboard_ids ?? []).filter(
                (id): id is number => Number.isInteger(id) && id > 0
            )
        )
    ];
    await Promise.all(
        dashboardIds.map((dashboardId) =>
            appendActivity({
                dashboardId,
                organizationId: input.organizationId,
                actorUserId: input.actorUserId,
                eventKind: input.eventKind,
                detail: {
                    assignmentId: input.assignmentId,
                    subjectType: input.subjectType,
                    subjectId: input.subjectId,
                    personaId: input.personaId
                }
            })
        )
    );
}

// ANSWER — read recent rows in occurred_at DESC order. No state change.
export async function listActivity(
    input: ListInput
): Promise<DashboardActivityEntry[]> {
    const result = await callMethod('ui.fn_dashboard_activity_list', {
        p_dashboard_id: input.dashboardId,
        p_limit: input.limit ?? 20
    });
    return ((result?.rows ?? []) as ActivityRow[]).map(rowToEntry);
}
