import type {AssignmentScope} from '@contracts/assignment';
import type {DashboardActivityKind} from './placesDashboardsDashboardActivityStore.types';

export interface ActivityRow {
    id: number | string;
    dashboard_id: number | string;
    organization_id: string;
    actor_user_id: string | null;
    event_kind: string;
    detail: unknown;
    occurred_at: Date | string;
}

export interface AppendInput {
    dashboardId: number;
    organizationId: string;
    actorUserId: string | null;
    eventKind: DashboardActivityKind;
    detail?: Record<string, unknown>;
}

export interface AppendDashboardSharingActivityInput {
    organizationId: string;
    actorUserId: string | null;
    eventKind: 'shared' | 'unshared';
    assignmentId: string;
    subjectType: string;
    subjectId: string;
    personaId: string;
    scope: AssignmentScope;
}

export interface ListInput {
    dashboardId: number;
    limit?: number;
}
