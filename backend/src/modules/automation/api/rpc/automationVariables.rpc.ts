import {VARIABLES_DESCRIBE} from '@contracts/variables';
import {
    VariablesDeleteParamsDto,
    VariablesGetParamsDto,
    VariablesSetParamsDto
} from '@contracts/variables.params.dto';
import {
    NoRecord,
    RequirePermission,
    RpcController,
    RpcMethod
} from '@platform/rpc/utils/rpcCoreController.util';

import {AutomationVariablesService} from '../../application/services/variables/automationVariables.service';
import {VARIABLES_RPC} from '../dto/automationRpc.dto';
import {AUTOMATION_PERMISSION} from '../permissions/automationRpc.permission';

import type {Caller} from '@platform/rpc/Caller';
import type {DescribeOutput} from '@platform/rpc/types/describe';

/** variables.* RPC methods: check the call, hand the work to the variables service. */
@RpcController({
    name: VARIABLES_RPC.namespace,
    viewerVisible: VARIABLES_RPC.viewerVisible
})
export class AutomationVariablesRpc {
    public constructor(
        private readonly variables: AutomationVariablesService
    ) {}

    @NoRecord()
    @RpcMethod(VARIABLES_RPC.method.Describe)
    @RequirePermission(AUTOMATION_PERMISSION.open)
    public describe(): DescribeOutput {
        return VARIABLES_DESCRIBE;
    }

    // Variables can hold secrets/operational data — actions:read.
    @NoRecord()
    @RpcMethod(VARIABLES_RPC.method.List)
    @RequirePermission(AUTOMATION_PERMISSION.readActions)
    public list(params: unknown, sender: Caller) {
        return this.variables.list(params, sender);
    }

    @NoRecord()
    @RpcMethod(VARIABLES_RPC.method.Get, {params: VariablesGetParamsDto})
    @RequirePermission(AUTOMATION_PERMISSION.readActions)
    public get(v: VariablesGetParamsDto, sender: Caller) {
        return this.variables.get(v, sender);
    }

    @RpcMethod(VARIABLES_RPC.method.Set, {params: VariablesSetParamsDto})
    @RequirePermission(AUTOMATION_PERMISSION.updateActions)
    public set(v: VariablesSetParamsDto, sender: Caller) {
        return this.variables.set(v, sender);
    }

    @RpcMethod(VARIABLES_RPC.method.Delete, {params: VariablesDeleteParamsDto})
    @RequirePermission(AUTOMATION_PERMISSION.deleteActions)
    public delete(v: VariablesDeleteParamsDto, sender: Caller) {
        return this.variables.delete(v, sender);
    }
}
