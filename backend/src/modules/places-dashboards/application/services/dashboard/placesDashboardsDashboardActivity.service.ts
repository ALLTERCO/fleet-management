import {DASHBOARD_ACTIVITY_LIST_PARAMS_SCHEMA} from '@contracts/dashboard';
import {Injectable} from '@nestjs/common';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';
import {getLogger} from '@platform/shared/services/logging/logger';

import {appendActivity, listActivity} from '../dashboardActivityStore';
import {PlacesDashboardsDashboardAccessService} from './placesDashboardsDashboardAccess.service';

import type {Caller} from '@platform/rpc/Caller';
import type {DashboardActivityKind} from '../../types/placesDashboardsDashboardActivityStore.types';

/** What PlacesDashboardsDashboardActivityService offers its takers. */
interface PlacesDashboardsDashboardActivityServiceContract
    extends Pick<
        PlacesDashboardsDashboardActivityService,
        'recordActivity' | 'activityList'
    > {}

@Injectable()
export class PlacesDashboardsDashboardActivityService
    implements PlacesDashboardsDashboardActivityServiceContract
{
    private static readonly activityLogger = getLogger('DashboardActivity');

    public constructor(
        private readonly access: PlacesDashboardsDashboardAccessService
    ) {}

    // Best-effort: a logging failure must not break the mutation that already succeeded
    public async recordActivity(input: {
        dashboardId: number;
        organizationId: string;
        actorUserId: string | null;
        eventKind: DashboardActivityKind;
        detail?: Record<string, unknown>;
    }): Promise<void> {
        try {
            await appendActivity(input);
        } catch (err) {
            PlacesDashboardsDashboardActivityService.activityLogger.error(
                `Failed to record dashboard activity ${input.eventKind}`,
                {err}
            );
        }
    }

    // Asserts org ownership first so org A cannot read org B's dashboard log entries
    public async activityList(params: unknown, sender: Caller) {
        const p = validateOrThrow<{dashboardId: number; limit?: number}>(
            params,
            DASHBOARD_ACTIVITY_LIST_PARAMS_SCHEMA
        );
        await this.access.assertOwnedBySenderOrg(p.dashboardId, sender);
        const items = await listActivity({
            dashboardId: p.dashboardId,
            limit: p.limit
        });
        return {items};
    }
}
