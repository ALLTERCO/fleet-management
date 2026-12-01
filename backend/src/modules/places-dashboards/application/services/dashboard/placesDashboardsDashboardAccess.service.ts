import {type Dashboard} from '@contracts/dashboard';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import {callMethod, queryRows} from '@platform/database/PostgresProvider';
import {requireOrganizationId} from '@platform/rpc/scope';
import {DomainError} from '@platform/shared/errors/domainError';

import {collectRefIds} from '../../utils/placesDashboardsDashboardAccess.util';
import {DashboardRegistry} from '../dashboardRegistry';
import {rowToDashboard} from './rowTransform';

import type {Caller} from '@platform/rpc/Caller';
import type {DashboardRow} from '../../types/placesDashboardsRowTransform.types';

const ORG_SCOPED_TABLES = {
    'device.list': 'device.list',
    'organization.groups': 'organization.groups',
    'organization.locations': 'organization.locations',
    'organization.tags': 'organization.tags',
    'ui.dashboard_item_action': 'ui.dashboard_item_action'
} as const;

type OrgScopedTable = keyof typeof ORG_SCOPED_TABLES;

/** What PlacesDashboardsDashboardAccessService offers its takers. */
interface PlacesDashboardsDashboardAccessServiceContract
    extends Pick<
        PlacesDashboardsDashboardAccessService,
        | 'ensureBootstrapped'
        | 'assertOwnedBySenderOrg'
        | 'assertDashboardItemRefsBelongToOrg'
        | 'assertDashboardItemRefsBatchBelongToOrg'
        | 'fetchOne'
        | 'fetchDashboard'
    > {}

@Injectable()
export class PlacesDashboardsDashboardAccessService
    implements PlacesDashboardsDashboardAccessServiceContract
{
    public constructor(private readonly dashboardRegistry: DashboardRegistry) {}

    // Idempotent org bootstrap via fn_profile_ensure (single SoT).
    public async ensureBootstrapped(orgId: string): Promise<void> {
        await callMethod('organization.fn_profile_ensure', {
            p_id: orgId,
            p_default_dashboard_name: tuning.dashboard.dashboardName,
            p_default_dashboard_type: tuning.dashboard.dashboardType
        });
    }

    // CRUD permissions do not check org, so ALL-scope update would leak across tenants
    public async assertOwnedBySenderOrg(
        dashboardId: number,
        sender: Caller
    ): Promise<void> {
        const orgId = requireOrganizationId(sender);
        const owns = await this.dashboardRegistry.dashboardBelongsToOrg(
            dashboardId,
            orgId
        );
        if (!owns) {
            throw DomainError.notFound('dashboard', String(dashboardId));
        }
    }

    public async assertDashboardItemRefsBelongToOrg(
        orgId: string,
        item: {
            deviceId?: number | null;
            groupId?: number | null;
            locationId?: number | null;
            tagId?: number | null;
            actionId?: number | null;
        }
    ): Promise<void> {
        await this.assertDashboardItemRefsBatchBelongToOrg(orgId, [item]);
    }

    // One query per ref kind at most; throws not-found on the first missing ref, as per item
    public async assertDashboardItemRefsBatchBelongToOrg(
        orgId: string,
        items: ReadonlyArray<{
            deviceId?: number | null;
            groupId?: number | null;
            locationId?: number | null;
            tagId?: number | null;
            actionId?: number | null;
        }>
    ): Promise<void> {
        const deviceIds = collectRefIds(items, 'deviceId');
        const groupIds = collectRefIds(items, 'groupId');
        const locationIds = collectRefIds(items, 'locationId');
        const tagIds = collectRefIds(items, 'tagId');
        const actionIds = collectRefIds(items, 'actionId');

        await Promise.all([
            this.assertOrgRowsBatch('device.list', deviceIds, orgId, 'device'),
            this.assertOrgRowsBatch(
                'organization.groups',
                groupIds,
                orgId,
                'organization.groups'
            ),
            this.assertOrgRowsBatch(
                'organization.locations',
                locationIds,
                orgId,
                'organization.locations'
            ),
            this.assertOrgRowsBatch(
                'organization.tags',
                tagIds,
                orgId,
                'organization.tags'
            ),
            this.assertOrgRowsBatch(
                'ui.dashboard_item_action',
                actionIds,
                orgId,
                'ui.dashboard_item_action'
            )
        ]);
    }

    private async assertOrgRowsBatch(
        table: OrgScopedTable,
        ids: readonly number[],
        orgId: string,
        notFoundKind: string
    ): Promise<void> {
        if (ids.length === 0) return;
        const tableName = ORG_SCOPED_TABLES[table];
        const rows = await queryRows<{id: number}>(
            `SELECT id FROM ${tableName}
              WHERE organization_id = $1 AND id = ANY($2::bigint[])`,
            [orgId, [...ids]]
        );
        const found = new Set(rows.map((r) => r.id));
        for (const id of ids) {
            if (!found.has(id)) throw DomainError.notFound(notFoundKind);
        }
    }

    private async fetchDashboardRow(
        id: number,
        sender: Caller
    ): Promise<DashboardRow | undefined> {
        const res = await callMethod('ui.fn_dashboard_fetch_v2', {
            p_organization_id: requireOrganizationId(sender),
            p_user_id: sender.getUserId() ?? null
        });
        return (res?.rows ?? []).find((r: DashboardRow) => r.id === id);
    }

    public async fetchOne(id: number, sender: Caller): Promise<Dashboard> {
        const row = await this.fetchDashboardRow(id, sender);
        if (!row) throw DomainError.notFound('dashboard', String(id));
        return rowToDashboard(row);
    }

    // Read-after-write helper. Single SQL pass; callers don't refetch.
    public async fetchDashboard(dashboardId: number, sender: Caller) {
        const row = await this.fetchDashboardRow(dashboardId, sender);
        if (!row) throw new DomainError('DashboardNotFound');
        return rowToDashboard(row);
    }
}
