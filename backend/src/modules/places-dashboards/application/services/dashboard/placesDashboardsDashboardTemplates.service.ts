import {
    DASHBOARD_TEMPLATE_CREATE_PARAMS_SCHEMA,
    DASHBOARD_TEMPLATE_PREVIEW_PARAMS_SCHEMA,
    DASHBOARD_TEMPLATE_SAVE_FROM_DASHBOARD_PARAMS_SCHEMA,
    DASHBOARD_TEMPLATE_UPDATE_PARAMS_SCHEMA
} from '@contracts/dashboard';
import {
    DashboardTemplateDeleteParamsSchemaDto,
    DashboardTemplateGetParamsSchemaDto,
    DashboardTemplateListParamsSchemaDto
} from '@contracts/dashboard.params.dto';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import {callMethod} from '@platform/database/PostgresProvider';
import {requireOrganizationId} from '@platform/rpc/scope';
import {translatePgError} from '@platform/rpc/types/dbErrors';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';
import {DomainError} from '@platform/shared/errors/domainError';

import {rowToDashboardTemplate} from '../../utils/placesDashboardsRowTransform.util';
import {DashboardRegistry} from '../dashboardRegistry';
import {PlacesDashboardsDashboardAccessService} from './placesDashboardsDashboardAccess.service';

import type {Caller} from '@platform/rpc/Caller';
import type {DashboardTemplateRow} from '../../types/placesDashboardsRowTransform.types';

/** What PlacesDashboardsDashboardTemplatesService offers its takers. */
interface PlacesDashboardsDashboardTemplatesServiceContract
    extends Pick<
        PlacesDashboardsDashboardTemplatesService,
        | 'templateList'
        | 'templateGet'
        | 'templatePreview'
        | 'templateCreate'
        | 'templateUpdate'
        | 'templateDelete'
        | 'templateSaveFromDashboard'
    > {}

@Injectable()
export class PlacesDashboardsDashboardTemplatesService
    implements PlacesDashboardsDashboardTemplatesServiceContract
{
    public constructor(
        private readonly dashboardRegistry: DashboardRegistry,
        private readonly access: PlacesDashboardsDashboardAccessService
    ) {}

    public async templateList(
        p: DashboardTemplateListParamsSchemaDto,
        sender: Caller
    ) {
        const orgId = requireOrganizationId(sender, p);
        const res = await callMethod('ui.fn_dashboard_template_list', {
            p_organization_id: orgId,
            p_dashboard_type: p.dashboardType ?? null,
            p_include_builtin: p.includeBuiltin ?? true
        });
        return {items: (res?.rows ?? []).map(rowToDashboardTemplate)};
    }

    public async templateGet(
        p: DashboardTemplateGetParamsSchemaDto,
        sender: Caller
    ) {
        const orgId = requireOrganizationId(sender, p);
        const row = await this.fetchTemplate(p.key, orgId);
        return rowToDashboardTemplate(row);
    }

    public async templatePreview(params: unknown, sender: Caller) {
        const p = validateOrThrow<{
            key: string;
            scope?: {groupId?: number; locationId?: number; tagId?: number};
            organizationId?: string;
        }>(params, DASHBOARD_TEMPLATE_PREVIEW_PARAMS_SCHEMA);
        const orgId = requireOrganizationId(sender, p);
        const tpl = await this.fetchTemplate(p.key, orgId);
        const {items, missingDevices} =
            await this.dashboardRegistry.materializeTemplateItems(
                tpl.seed,
                p.scope ?? {},
                orgId
            );
        return {items, missingDevices};
    }

    public async templateCreate(params: unknown, sender: Caller) {
        const p = validateOrThrow<{
            key: string;
            label: string;
            description?: string | null;
            dashboardType: string;
            seed: object;
            organizationId?: string;
        }>(params, DASHBOARD_TEMPLATE_CREATE_PARAMS_SCHEMA);
        const orgId = requireOrganizationId(sender, p);
        await this.assertTemplateBudget(orgId);
        try {
            const res = await callMethod('ui.fn_dashboard_template_create', {
                p_key: p.key,
                p_label: p.label,
                p_description: p.description ?? null,
                p_dashboard_type: p.dashboardType,
                p_seed: JSON.stringify(p.seed),
                p_organization_id: orgId,
                p_is_builtin: false
            });
            return rowToDashboardTemplate(res?.rows?.[0]);
        } catch (err) {
            if (err instanceof DomainError) throw err;
            throw translatePgError(err, 'dashboard template create');
        }
    }

    public async templateUpdate(params: unknown, sender: Caller) {
        const p = validateOrThrow<{
            key: string;
            label?: string;
            description?: string | null;
            seed?: object;
            organizationId?: string;
        }>(params, DASHBOARD_TEMPLATE_UPDATE_PARAMS_SCHEMA);
        const orgId = requireOrganizationId(sender, p);
        const existing = await this.fetchTemplate(p.key, orgId);
        if (existing.is_builtin && existing.organization_id === null) {
            throw new DomainError('DashboardTemplateBuiltinReadonly');
        }
        const res = await callMethod('ui.fn_dashboard_template_update', {
            p_key: p.key,
            p_organization_id: orgId,
            p_label: p.label ?? null,
            p_description: p.description === undefined ? null : p.description,
            p_seed: p.seed ? JSON.stringify(p.seed) : null
        });
        return rowToDashboardTemplate(res?.rows?.[0]);
    }

    public async templateDelete(
        p: DashboardTemplateDeleteParamsSchemaDto,
        sender: Caller
    ) {
        const orgId = requireOrganizationId(sender, p);
        const existing = await this.fetchTemplate(p.key, orgId);
        if (existing.is_builtin && existing.organization_id === null) {
            throw new DomainError('DashboardTemplateBuiltinReadonly');
        }
        const res = await callMethod('ui.fn_dashboard_template_delete', {
            p_key: p.key,
            p_organization_id: orgId
        });
        const deleted = res?.rows?.[0]?.deleted;
        if (!deleted) throw new DomainError('DashboardTemplateNotFound');
        return {deleted};
    }

    public async templateSaveFromDashboard(params: unknown, sender: Caller) {
        const p = validateOrThrow<{
            dashboardId: number;
            key: string;
            label: string;
            description?: string | null;
            organizationId?: string;
        }>(params, DASHBOARD_TEMPLATE_SAVE_FROM_DASHBOARD_PARAMS_SCHEMA);
        await this.access.assertOwnedBySenderOrg(p.dashboardId, sender);
        const orgId = requireOrganizationId(sender, p);
        await this.assertTemplateBudget(orgId);
        const dash = await this.access.fetchDashboard(p.dashboardId, sender);
        const seed = {
            staticItems: dash.items.map((it) => ({
                kind: it.kind,
                deviceId: it.deviceId,
                entitySubId: it.entitySubId,
                groupId: it.groupId,
                locationId: it.locationId,
                tagId: it.tagId,
                actionId: it.actionId,
                widgetKind: it.widgetKind,
                widgetConfig: it.widgetConfig,
                order: it.order,
                size: it.size,
                mobileLayout: it.mobileLayout
            })),
            settings: dash.settings
        };
        try {
            const res = await callMethod('ui.fn_dashboard_template_create', {
                p_key: p.key,
                p_label: p.label,
                p_description: p.description ?? null,
                p_dashboard_type: dash.dashboardType,
                p_seed: JSON.stringify(seed),
                p_organization_id: orgId,
                p_is_builtin: false
            });
            return rowToDashboardTemplate(res?.rows?.[0]);
        } catch (err) {
            if (err instanceof DomainError) throw err;
            throw translatePgError(err, 'dashboard template save');
        }
    }

    private async fetchTemplate(
        key: string,
        orgId: string
    ): Promise<DashboardTemplateRow> {
        const res = await callMethod('ui.fn_dashboard_template_get', {
            p_key: key,
            p_organization_id: orgId
        });
        const row = res?.rows?.[0];
        if (!row) throw new DomainError('DashboardTemplateNotFound');
        return row;
    }

    private async assertTemplateBudget(orgId: string): Promise<void> {
        const res = await callMethod('ui.fn_dashboard_template_list', {
            p_organization_id: orgId,
            p_dashboard_type: null,
            p_include_builtin: false
        });
        const count = (res?.rows ?? []).length;
        if (count >= tuning.dashboard.maxTemplatesPerOrg) {
            throw DomainError.invalidParams(
                `org template count would exceed max (${tuning.dashboard.maxTemplatesPerOrg})`
            );
        }
    }
}
