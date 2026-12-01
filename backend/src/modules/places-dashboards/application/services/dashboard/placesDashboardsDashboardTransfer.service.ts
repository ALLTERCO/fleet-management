import {
    DASHBOARD_CLONE_PARAMS_SCHEMA,
    DASHBOARD_IMPORT_PARAMS_SCHEMA
} from '@contracts/dashboard';
import {DashboardExportParamsSchemaDto} from '@contracts/dashboard.params.dto';
import {IdentityAccessFacade} from '@modules/identity-access/public/facade/identityAccess.facade';
import {Injectable} from '@nestjs/common';
import {callMethod} from '@platform/database/PostgresProvider';
import {requireOrganizationId} from '@platform/rpc/scope';
import {translatePgError} from '@platform/rpc/types/dbErrors';
import RpcError from '@platform/rpc/types/RpcError';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';
import {DomainError} from '@platform/shared/errors/domainError';

import {DashboardGrafanaCodec} from '../dashboardGrafanaCodec';
import {DashboardRegistry} from '../dashboardRegistry';
import {PlacesDashboardsDeviceEventsService} from '../placesDashboardsDeviceEvents.service';
import {PlacesDashboardsDashboardAccessService} from './placesDashboardsDashboardAccess.service';

import type {Caller} from '@platform/rpc/Caller';

/** What PlacesDashboardsDashboardTransferService offers its takers. */
interface PlacesDashboardsDashboardTransferServiceContract
    extends Pick<
        PlacesDashboardsDashboardTransferService,
        'exportDashboard' | 'importDashboard' | 'clone'
    > {}

@Injectable()
export class PlacesDashboardsDashboardTransferService
    implements PlacesDashboardsDashboardTransferServiceContract
{
    public constructor(
        private readonly identityAccess: IdentityAccessFacade,
        private readonly grafanaCodec: DashboardGrafanaCodec,
        private readonly dashboardRegistry: DashboardRegistry,
        private readonly access: PlacesDashboardsDashboardAccessService,
        private readonly events: PlacesDashboardsDeviceEventsService
    ) {}

    public async exportDashboard(
        p: DashboardExportParamsSchemaDto,
        sender: Caller
    ) {
        await this.access.assertOwnedBySenderOrg(p.id, sender);
        const dash = await this.access.fetchDashboard(p.id, sender);
        const format = p.format ?? 'fm';
        const json =
            format === 'grafana' ? this.grafanaCodec.toGrafana(dash) : dash;
        return {format, json};
    }

    public async importDashboard(params: unknown, sender: Caller) {
        const p = validateOrThrow<{
            json: unknown;
            format?: 'fm' | 'grafana';
            name?: string;
            scope?: {groupId?: number; locationId?: number; tagId?: number};
            organizationId?: string;
        }>(params, DASHBOARD_IMPORT_PARAMS_SCHEMA);
        const orgId = requireOrganizationId(sender, p);
        const imported =
            (p.format ?? 'fm') === 'grafana'
                ? this.grafanaCodec.fromGrafana(p.json)
                : this.grafanaCodec.fromFmJson(p.json);
        const name = (p.name ?? imported.name).trim();
        const scope = p.scope ?? imported.scope;
        try {
            if (imported.items.length > 0) {
                await this.access.assertDashboardItemRefsBatchBelongToOrg(
                    orgId,
                    imported.items
                );
            }
            const row = await this.dashboardRegistry.createDashboardScoped({
                organizationId: orgId,
                ownerUserId: sender.getUserId() ?? null,
                name,
                dashboardType: imported.dashboardType,
                locationId: scope.locationId,
                groupId: scope.groupId,
                tagId: scope.tagId,
                items: imported.items,
                activityDetail: {source: 'import', format: p.format ?? 'fm'}
            });
            this.events.emitDashboardCreated(row.id, name, orgId);
            return await this.access.fetchDashboard(row.id, sender);
        } catch (err) {
            if (err instanceof RpcError || err instanceof DomainError)
                throw err;
            throw translatePgError(err, 'dashboard import');
        }
    }

    public async clone(params: unknown, sender: Caller) {
        const p = validateOrThrow<{
            id: number;
            name: string;
            scope?: {groupId?: number; locationId?: number; tagId?: number};
        }>(params, DASHBOARD_CLONE_PARAMS_SCHEMA);
        this.identityAccess.requireComponentPermission(
            sender,
            'dashboards',
            'read',
            p.id
        );
        await this.access.assertOwnedBySenderOrg(p.id, sender);
        const orgId = requireOrganizationId(sender);
        const scope = p.scope ?? {};
        try {
            const res = await callMethod('ui.fn_dashboard_clone', {
                p_source_id: p.id,
                p_organization_id: orgId,
                p_name: p.name.trim(),
                p_group_id: scope.groupId ?? null,
                p_location_id: scope.locationId ?? null,
                p_tag_id: scope.tagId ?? null,
                p_owner_user_id: sender.getUserId() ?? null
            });
            const newId = res?.rows?.[0]?.fn_dashboard_clone;
            if (typeof newId !== 'number') {
                throw new DomainError('DashboardNotFound');
            }
            this.events.emitDashboardCreated(newId, p.name, orgId);
            return await this.access.fetchDashboard(newId, sender);
        } catch (err) {
            if (err instanceof RpcError || err instanceof DomainError)
                throw err;
            throw translatePgError(err, 'dashboard clone');
        }
    }
}
