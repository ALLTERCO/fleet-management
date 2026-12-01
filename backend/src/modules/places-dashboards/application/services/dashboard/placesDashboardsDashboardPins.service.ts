import {
    DASHBOARD_LIST_PINNED_PARAMS_SCHEMA,
    DASHBOARD_REORDER_PINS_PARAMS_SCHEMA
} from '@contracts/dashboard';
import {
    DashboardClearDefaultParamsSchemaDto,
    DashboardGetDefaultParamsSchemaDto,
    DashboardPinParamsSchemaDto,
    DashboardSetDefaultParamsSchemaDto,
    DashboardUnpinParamsSchemaDto
} from '@contracts/dashboard.params.dto';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import {callMethod} from '@platform/database/PostgresProvider';
import {requireOrganizationId} from '@platform/rpc/scope';
import RpcError from '@platform/rpc/types/RpcError';
import {toIso} from '@platform/rpc/utils/pgRows';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';
import {DomainError} from '@platform/shared/errors/domainError';

import {PlacesDashboardsDashboardAccessService} from './placesDashboardsDashboardAccess.service';

import type {Caller} from '@platform/rpc/Caller';
import type {DashboardPinRow} from '../../types/placesDashboardsRowTransform.types';

/** What PlacesDashboardsDashboardPinsService offers its takers. */
interface PlacesDashboardsDashboardPinsServiceContract
    extends Pick<
        PlacesDashboardsDashboardPinsService,
        | 'getDefault'
        | 'setDefault'
        | 'clearDefault'
        | 'listPinned'
        | 'pin'
        | 'unpin'
        | 'reorderPins'
    > {}

@Injectable()
export class PlacesDashboardsDashboardPinsService
    implements PlacesDashboardsDashboardPinsServiceContract
{
    public constructor(
        private readonly access: PlacesDashboardsDashboardAccessService
    ) {}

    public async getDefault(
        p: DashboardGetDefaultParamsSchemaDto,
        sender: Caller
    ) {
        const orgId = requireOrganizationId(sender, p);
        const res = await callMethod('ui.fn_dashboard_get_default', {
            p_organization_id: orgId
        });
        const id = res?.rows?.[0]?.id;
        const readable =
            typeof id === 'number' &&
            sender.evaluateComponentPermission({
                component: 'dashboards',
                operation: 'read',
                itemId: id
            }) === true;
        return {id: readable ? id : null};
    }

    public async setDefault(
        p: DashboardSetDefaultParamsSchemaDto,
        sender: Caller
    ) {
        await this.access.assertOwnedBySenderOrg(p.id, sender);
        const orgId = requireOrganizationId(sender, p);
        const res = await callMethod('ui.fn_dashboard_set_default', {
            p_dashboard_id: p.id,
            p_organization_id: orgId
        });
        const ok = res?.rows?.[0]?.fn_dashboard_set_default ?? false;
        if (!ok) throw new DomainError('DashboardNotFound');
        return {id: p.id};
    }

    public async clearDefault(
        p: DashboardClearDefaultParamsSchemaDto,
        sender: Caller
    ) {
        const orgId = requireOrganizationId(sender, p);
        await callMethod('ui.fn_dashboard_clear_default', {
            p_organization_id: orgId
        });
        return {};
    }

    public async listPinned(params: unknown, sender: Caller) {
        validateOrThrow<Record<string, never>>(
            params ?? {},
            DASHBOARD_LIST_PINNED_PARAMS_SCHEMA
        );
        const userId = sender.getUserId();
        if (!userId) throw RpcError.Unauthorized();
        const res = await callMethod('ui.fn_dashboard_list_pinned', {
            p_user_id: userId
        });
        const items = (res?.rows ?? [])
            .map((r: DashboardPinRow) => ({
                dashboardId: r.dashboard_id,
                sortOrder: r.sort_order,
                pinnedAt: toIso(r.pinned_at) ?? ''
            }))
            .filter(
                (item: {
                    dashboardId: number;
                    sortOrder: number;
                    pinnedAt: string;
                }) =>
                    sender.evaluateComponentPermission({
                        component: 'dashboards',
                        operation: 'read',
                        itemId: item.dashboardId
                    }) === true
            );
        return {items};
    }

    // Pins are per-user UI state, so 'read' is the right authority, not 'update'.
    public async pin(p: DashboardPinParamsSchemaDto, sender: Caller) {
        await this.access.assertOwnedBySenderOrg(p.id, sender);
        const userId = sender.getUserId();
        if (!userId) throw RpcError.Unauthorized();
        const countRes = await callMethod('ui.fn_dashboard_list_pinned', {
            p_user_id: userId
        });
        if ((countRes?.rows ?? []).length >= tuning.dashboard.maxPinsPerUser) {
            throw DomainError.invalidParams(
                `pin count would exceed max (${tuning.dashboard.maxPinsPerUser})`
            );
        }
        await callMethod('ui.fn_dashboard_pin', {
            p_user_id: userId,
            p_dashboard_id: p.id,
            p_sort_order: p.sortOrder ?? null
        });
        return {pinned: true};
    }

    public async unpin(p: DashboardUnpinParamsSchemaDto, sender: Caller) {
        const userId = sender.getUserId();
        if (!userId) throw RpcError.Unauthorized();
        await callMethod('ui.fn_dashboard_unpin', {
            p_user_id: userId,
            p_dashboard_id: p.id
        });
        return {unpinned: true};
    }

    public async reorderPins(params: unknown, sender: Caller) {
        const p = validateOrThrow<{ids: number[]}>(
            params,
            DASHBOARD_REORDER_PINS_PARAMS_SCHEMA
        );
        const userId = sender.getUserId();
        if (!userId) throw RpcError.Unauthorized();
        await callMethod('ui.fn_dashboard_reorder_pins', {
            p_user_id: userId,
            p_ids: p.ids
        });
        return {};
    }
}
