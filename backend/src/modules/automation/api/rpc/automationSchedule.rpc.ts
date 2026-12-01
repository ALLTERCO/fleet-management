// Schedule.* — device-side cron-style scheduler. Mirrors Shelly Schedule.* 1:1.
import {SCHEDULE_DESCRIBE} from '@contracts/schedule';
import {
    ScheduleCreateParamsSchemaDto,
    ScheduleDeleteAllParamsSchemaDto,
    ScheduleDeleteParamsSchemaDto,
    ScheduleListParamsSchemaDto,
    ScheduleUpdateParamsSchemaDto
} from '@contracts/schedule.params.dto';
import {
    NoRecord,
    RequirePermission,
    RpcController,
    RpcMethod
} from '@platform/rpc/utils/rpcCoreController.util';

import {AutomationScheduleService} from '../../application/services/schedule/automationSchedule.service';
import {SCHEDULE_RPC} from '../dto/automationRpc.dto';
import {AUTOMATION_PERMISSION} from '../permissions/automationRpc.permission';

import type {Caller} from '@platform/rpc/Caller';
import type {DescribeOutput} from '@platform/rpc/types/describe';

/** schedule.* RPC methods: check the call, hand the work to the schedule service. */
@RpcController({name: SCHEDULE_RPC.namespace})
export class AutomationScheduleRpc {
    public constructor(private readonly schedule: AutomationScheduleService) {}

    @NoRecord()
    @RpcMethod(SCHEDULE_RPC.method.Describe)
    @RequirePermission(AUTOMATION_PERMISSION.open)
    public describe(): DescribeOutput {
        return SCHEDULE_DESCRIBE;
    }

    @RpcMethod(SCHEDULE_RPC.method.List, {params: ScheduleListParamsSchemaDto})
    @RequirePermission(AUTOMATION_PERMISSION.readDevice)
    public list(params: ScheduleListParamsSchemaDto, sender: Caller) {
        return this.schedule.list(params, sender);
    }

    @RpcMethod(SCHEDULE_RPC.method.Create, {
        params: ScheduleCreateParamsSchemaDto
    })
    @RequirePermission(AUTOMATION_PERMISSION.updateDevice)
    public create(params: ScheduleCreateParamsSchemaDto, sender: Caller) {
        return this.schedule.create(params, sender);
    }

    @RpcMethod(SCHEDULE_RPC.method.Update, {
        params: ScheduleUpdateParamsSchemaDto
    })
    @RequirePermission(AUTOMATION_PERMISSION.updateDevice)
    public update(params: ScheduleUpdateParamsSchemaDto, sender: Caller) {
        return this.schedule.update(params, sender);
    }

    @RpcMethod(SCHEDULE_RPC.method.Delete, {
        params: ScheduleDeleteParamsSchemaDto
    })
    @RequirePermission(AUTOMATION_PERMISSION.updateDevice)
    public delete(params: ScheduleDeleteParamsSchemaDto, sender: Caller) {
        return this.schedule.rpcDelete(params, sender);
    }

    @RpcMethod(SCHEDULE_RPC.method.DeleteAll, {
        params: ScheduleDeleteAllParamsSchemaDto
    })
    @RequirePermission(AUTOMATION_PERMISSION.updateDevice)
    public deleteAll(params: ScheduleDeleteAllParamsSchemaDto, sender: Caller) {
        return this.schedule.deleteAll(params, sender);
    }
}
