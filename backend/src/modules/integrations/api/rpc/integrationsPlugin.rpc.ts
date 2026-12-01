// The bare `plugin` namespace manages the registry; per-plugin `plugin:<name>` namespaces stay Components.
import {PLUGIN_DESCRIBE} from '@contracts/plugin';
import {
    PluginRemoveParamsSchemaDto,
    PluginUploadParamsSchemaDto
} from '@contracts/plugin.params.dto';
import {
    NoRecord,
    RequirePermission,
    RpcAlias,
    RpcController,
    RpcMethod
} from '@platform/rpc/utils/rpcCoreController.util';

import {IntegrationsPluginManagerService} from '../../application/services/plugins/integrationsPluginManager.service';
import {PLUGIN_RPC} from '../dto/integrationsRpc.dto';
import {INTEGRATIONS_PERMISSION} from '../permissions/integrationsRpc.permission';

import type {Caller} from '@platform/rpc/Caller';
import type {DescribeOutput} from '@platform/rpc/types/describe';

/** plugin.* RPC methods: check the call, hand the work to the plugin manager. */
@RpcController({name: PLUGIN_RPC.namespace})
export class IntegrationsPluginRpc {
    public constructor(
        private readonly pluginManager: IntegrationsPluginManagerService
    ) {}

    @NoRecord()
    @RpcMethod(PLUGIN_RPC.method.Describe)
    @RequirePermission(INTEGRATIONS_PERMISSION.open)
    public describe(): DescribeOutput {
        return PLUGIN_DESCRIBE;
    }

    @RpcMethod(PLUGIN_RPC.method.List)
    @RpcAlias(PLUGIN_RPC.alias.List)
    @RequirePermission(INTEGRATIONS_PERMISSION.authenticatedRead)
    public list(params: unknown, sender: Caller) {
        return this.pluginManager.list(params, sender);
    }

    // Plugins run in-process fleet-wide — provider support only.
    @RpcMethod(PLUGIN_RPC.method.Upload, {params: PluginUploadParamsSchemaDto})
    @RpcAlias(PLUGIN_RPC.alias.Upload)
    @RequirePermission(INTEGRATIONS_PERMISSION.platformAdmin)
    public upload(v: PluginUploadParamsSchemaDto) {
        return this.pluginManager.upload(v);
    }

    @RpcMethod(PLUGIN_RPC.method.Remove, {params: PluginRemoveParamsSchemaDto})
    @RpcAlias(PLUGIN_RPC.alias.Remove)
    @RequirePermission(INTEGRATIONS_PERMISSION.platformAdmin)
    public remove(v: PluginRemoveParamsSchemaDto) {
        return this.pluginManager.remove(v);
    }
}
