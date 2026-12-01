/**
 * Admin namespace — system introspection + operator tools that don't
 * belong to any domain component:
 *   - Admin.ListCommands — enumerate every registered RPC surface
 *   - Admin.PostgresCall — allowlisted DB function dispatcher (admin)
 *   - Admin.ReconcileDevices — register store devices not yet in memory
 *
 * Permissions: `mapLegacyComponentName('admin')` returns null so every
 * method carries an explicit decorator. PostgresCall requires platform
 * admin; ReconcileDevices requires tenant admin; ListCommands is @ReadOnly.
 *
 * Device RPC relay lives on `Device.Call` — Admin.SendRPC was removed.
 */

import {Injectable} from '@nestjs/common';

import * as PostgresProvider from '../../../../../platform/database/PostgresProvider';
import Component from '../../../../../platform/rpc/component/Component';
import * as Commander from '../../../../../platform/rpc/services/Commander';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {buildListResponse} from '../../../../../platform/rpc/utils/listResponse';
import {ADMIN_DESCRIBE} from '../../../../../types/api/admin';
import {
    AdminListCommandsParamsSchemaDto,
    AdminPostgresCallParamsSchemaDto,
    AdminReconcileDevicesParamsSchemaDto
} from '../../../../../types/api/admin.params.dto';
import {
    canCrossOrganizationBoundary,
    canUseAuthenticatedRead,
    canUsePlatformAdmin,
    canUseTenantAdmin
} from '../../utils/authz/evaluator';
import {loadSavedDevices} from '../ports/deviceAdmin.slot';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

const ALLOWED_POSTGRES_PROVIDER_METHODS = new Set([
    'device.fn_fetch',
    'device.fn_fetch_batch',
    'device.fn_fetch_batch_by_ids',
    'device_em.fn_last_sync',
    'organization.fn_group_get',
    'organization.fn_group_list',
    'organization.fn_group_find_by_member',
    'device_em.fn_report_stats',
    'device_em.fn_report_stats_by_phase',
    'logging.fn_audit_log_query',
    'ui.fn_config_fetch',
    'ui.fn_dashboard_fetch_v2',
    'ui.fn_dashboard_item_action_fetch',
    'ui.fn_dashboard_item_count',
    'ui.fn_dashboard_settings_fetch',
    'ui.fn_menuitem_fetch'
]);

@Injectable()
export default class AdminComponent extends Component {
    constructor() {
        super('admin', {set_config_methods: false, auto_apply_config: false});
    }

    protected override getDefaultConfig(): Record<string, never> {
        return {};
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return ADMIN_DESCRIBE;
    }

    @Component.Expose('ListCommands', {
        params: AdminListCommandsParamsSchemaDto
    })
    @Component.CheckPermissions(canUseAuthenticatedRead)
    listCommands(_params: AdminListCommandsParamsSchemaDto) {
        const commands = Commander.listCommands();
        const arr = Array.isArray(commands) ? commands : [];
        return buildListResponse(arr, arr.length, 0, 0);
    }

    // provider support-only: allowlisted DB functions accept arbitrary args
    // (organizationId, device ids, audit filters) and most of them do
    // not defend against null/cross-org args themselves. Tenant admins
    // must reach this data through typed RPCs that route through
    // requireOrganizationId / per-device scope checks.
    @Component.Expose('PostgresCall', {
        params: AdminPostgresCallParamsSchemaDto
    })
    @Component.CheckPermissions(canUsePlatformAdmin)
    async postgresCall(v: AdminPostgresCallParamsSchemaDto) {
        if (!ALLOWED_POSTGRES_PROVIDER_METHODS.has(v.name)) {
            throw RpcError.InvalidRequest(
                `PostgresCall: "${v.name}" is not allowlisted`
            );
        }

        try {
            const raw = await PostgresProvider.callMethod(
                v.name,
                v.args ?? {},
                v.txId
            );
            const rows = Array.isArray(raw?.rows) ? raw.rows : raw;
            const safeRows = JSON.parse(JSON.stringify(rows));

            return {rows: safeRows};
        } catch (err: unknown) {
            throw RpcError.OperationFailed(`PostgresCall "${v.name}"`, err);
        }
    }

    // Register saved devices not yet in memory. A running FM only loads
    // devices from the store at boot, so rows inserted out-of-band (demo
    // seed, admin tooling) stay invisible until a restart; this picks them
    // up live without disturbing already-connected devices.
    @Component.Expose('ReconcileDevices', {
        params: AdminReconcileDevicesParamsSchemaDto
    })
    @Component.CheckPermissions(canUseTenantAdmin)
    async reconcileDevices(
        _params: AdminReconcileDevicesParamsSchemaDto,
        sender: Caller
    ) {
        // Scope to the caller's org so a tenant admin cannot register another
        // tenant's devices. Only a cross-org-privileged caller reconciles the
        // whole store (falling back to the deployment pin when unset).
        const orgId = canCrossOrganizationBoundary(sender)
            ? undefined
            : sender.getOrganizationId();
        const registered = await loadSavedDevices({
            skipRegistered: true,
            orgId
        });
        return {registered};
    }
}
