import {SCOPED_AUTOMATION_DESCRIBE} from '@contracts/scopedautomation';
import {
    ScopedAutomationDeleteParamsSchemaDto,
    ScopedAutomationIdParamsSchemaDto,
    ScopedAutomationRunParamsSchemaDto
} from '@contracts/scopedautomation.params.dto';
import {
    NoRecord,
    RequirePermission,
    RpcController,
    RpcMethod
} from '@platform/rpc/utils/rpcCoreController.util';

import {AutomationScopedApiService} from '../../application/services/nodeRed/automationScopedApi.service';
import {SCOPED_AUTOMATION_RPC} from '../dto/automationRpc.dto';
import {AUTOMATION_PERMISSION} from '../permissions/automationRpc.permission';

import type {Caller} from '@platform/rpc/Caller';
import type {DescribeOutput} from '@platform/rpc/types/describe';

/** scopedautomation.* RPC methods: the service decides who may author, so every method is open to reach. */
@RpcController({name: SCOPED_AUTOMATION_RPC.namespace})
export class AutomationScopedRpc {
    public constructor(
        private readonly scopedAutomation: AutomationScopedApiService
    ) {}

    @NoRecord()
    @RpcMethod(SCOPED_AUTOMATION_RPC.method.Describe)
    @RequirePermission(AUTOMATION_PERMISSION.open)
    public describe(): DescribeOutput {
        return SCOPED_AUTOMATION_DESCRIBE;
    }

    @RpcMethod(SCOPED_AUTOMATION_RPC.method.Create)
    @RequirePermission(AUTOMATION_PERMISSION.authenticatedWrite)
    public create(rawParams: unknown, sender: Caller) {
        return this.scopedAutomation.create(rawParams, sender);
    }

    @RpcMethod(SCOPED_AUTOMATION_RPC.method.List)
    @RequirePermission(AUTOMATION_PERMISSION.open)
    public list(rawParams: unknown, sender: Caller) {
        return this.scopedAutomation.list(rawParams, sender);
    }

    @RpcMethod(SCOPED_AUTOMATION_RPC.method.Get, {
        params: ScopedAutomationIdParamsSchemaDto
    })
    @RequirePermission(AUTOMATION_PERMISSION.open)
    public get(params: ScopedAutomationIdParamsSchemaDto, sender: Caller) {
        return this.scopedAutomation.get(params, sender);
    }

    @RpcMethod(SCOPED_AUTOMATION_RPC.method.Update)
    @RequirePermission(AUTOMATION_PERMISSION.authenticatedWrite)
    public update(rawParams: unknown, sender: Caller) {
        return this.scopedAutomation.update(rawParams, sender);
    }

    @RpcMethod(SCOPED_AUTOMATION_RPC.method.Delete, {
        params: ScopedAutomationDeleteParamsSchemaDto
    })
    @RequirePermission(AUTOMATION_PERMISSION.authenticatedWrite)
    public delete(
        params: ScopedAutomationDeleteParamsSchemaDto,
        sender: Caller
    ) {
        return this.scopedAutomation.delete(params, sender);
    }

    @NoRecord()
    @RpcMethod(SCOPED_AUTOMATION_RPC.method.Run, {
        params: ScopedAutomationRunParamsSchemaDto
    })
    @RequirePermission(AUTOMATION_PERMISSION.open)
    public run(params: ScopedAutomationRunParamsSchemaDto, sender: Caller) {
        return this.scopedAutomation.run(params, sender);
    }
}
