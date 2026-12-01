import {
    GRAFANA_DESCRIBE,
    GRAFANA_GET_CONFIG_PARAMS_SCHEMA
} from '@contracts/grafana';
import {GrafanaGetDashboardParamsSchemaDto} from '@contracts/grafana.params.dto';
import {findDashboardBySlug} from '@platform/config/utils/configGrafanaApi.util';
import {
    NoRecord,
    RequirePermission,
    RpcController,
    RpcMethod
} from '@platform/rpc/utils/rpcCoreController.util';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';

import {GrafanaConfig} from '../../application/services/grafana/grafanaConfig';
import {GRAFANA_RPC} from '../dto/placesDashboardsRpc.dto';
import {PLACES_DASHBOARDS_PERMISSION} from '../permissions/placesDashboardsRpc.permission';

import type {DescribeOutput} from '@platform/rpc/types/describe';

/** grafana.* RPC methods: check the call, hand the work to the Grafana config. */
@RpcController({
    name: GRAFANA_RPC.namespace,
    viewerVisible: GRAFANA_RPC.viewerVisible
})
export class PlacesDashboardsGrafanaRpc {
    public constructor(private readonly grafanaConfig: GrafanaConfig) {}

    @NoRecord()
    @RpcMethod(GRAFANA_RPC.method.Describe)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.open)
    public describe(): DescribeOutput {
        return GRAFANA_DESCRIBE;
    }

    @RpcMethod(GRAFANA_RPC.method.GetConfig)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.authenticatedRead)
    public async getConfig(params?: unknown) {
        validateOrThrow<Record<string, never>>(
            params ?? {},
            GRAFANA_GET_CONFIG_PARAMS_SCHEMA
        );
        return this.grafanaConfig.read();
    }

    @RpcMethod(GRAFANA_RPC.method.GetDashboard, {
        params: GrafanaGetDashboardParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.authenticatedRead)
    public async getDashboard(v: GrafanaGetDashboardParamsSchemaDto) {
        return findDashboardBySlug(await this.grafanaConfig.read(), v.slug);
    }
}
