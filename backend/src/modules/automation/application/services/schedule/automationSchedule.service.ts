// Schedule.* — device-side cron-style scheduler. Mirrors Shelly Schedule.* 1:1.

import {
    type ScheduleCreateResponse,
    type ScheduleDeleteAllResponse,
    type ScheduleDeleteResponse,
    type ScheduleJob,
    type ScheduleListResponse,
    type ScheduleUpdateResponse
} from '@contracts/schedule';
import {
    ScheduleCreateParamsSchemaDto,
    ScheduleDeleteAllParamsSchemaDto,
    ScheduleDeleteParamsSchemaDto,
    ScheduleListParamsSchemaDto,
    ScheduleUpdateParamsSchemaDto
} from '@contracts/schedule.params.dto';
import {DevicesRegistryFacade} from '@modules/devices/public/facade/devices.registry.facade';
import {Injectable} from '@nestjs/common';
import RpcError from '@platform/rpc/types/RpcError';
import {assertFirmwareMethodAllowed} from '@platform/rpc/utils/firmwareMethodGuard';
import {buildListResponse} from '@platform/rpc/utils/listResponse';

import type {Caller} from '@platform/rpc/Caller';

/** Device-side cron-style scheduler calls: list, create, update and delete. */
@Injectable()
export class AutomationScheduleService {
    constructor(private readonly devicesRegistry: DevicesRegistryFacade) {}

    private async callDevice<T>(
        shellyID: string,
        method: string,
        params: Record<string, unknown>
    ): Promise<T> {
        const device = this.devicesRegistry.getDevice(shellyID);
        if (!device) throw RpcError.DeviceNotFound();
        try {
            return (await device.sendRPC(method, params)) as T;
        } catch (err: unknown) {
            throw RpcError.DeviceFailed(method, err, shellyID);
        }
    }

    async list(
        params: ScheduleListParamsSchemaDto,
        _sender: Caller
    ): Promise<ScheduleListResponse> {
        const {shellyID} = params;
        const res = await this.callDevice<{jobs?: ScheduleJob[]}>(
            shellyID,
            'Schedule.List',
            {}
        );
        const items = Array.isArray(res?.jobs) ? res.jobs : [];
        return buildListResponse(items, items.length, 0, 0);
    }

    async create(
        params: ScheduleCreateParamsSchemaDto,
        _sender: Caller
    ): Promise<ScheduleCreateResponse> {
        const {shellyID, enable, timespec, calls} = params;
        assertFirmwareMethodAllowed('Schedule.Create', {calls});
        const res = await this.callDevice<{id?: number}>(
            shellyID,
            'Schedule.Create',
            {
                enable: enable ?? true,
                timespec,
                calls
            }
        );
        if (typeof res?.id !== 'number') {
            throw RpcError.DeviceFailed(
                'Schedule.Create',
                'device returned no schedule id',
                shellyID
            );
        }
        return {id: res.id};
    }

    async update(
        params: ScheduleUpdateParamsSchemaDto,
        _sender: Caller
    ): Promise<ScheduleUpdateResponse> {
        const {shellyID, id, enable, timespec, calls} = params;
        const devicePayload: Record<string, unknown> = {id};
        if (enable !== undefined) devicePayload.enable = enable;
        if (timespec !== undefined) devicePayload.timespec = timespec;
        if (calls !== undefined) devicePayload.calls = calls;
        assertFirmwareMethodAllowed('Schedule.Update', devicePayload);
        await this.callDevice(shellyID, 'Schedule.Update', devicePayload);
        return {success: true};
    }

    async rpcDelete(
        params: ScheduleDeleteParamsSchemaDto,
        _sender: Caller
    ): Promise<ScheduleDeleteResponse> {
        const {shellyID, id} = params;
        await this.callDevice(shellyID, 'Schedule.Delete', {id});
        return {success: true};
    }

    async deleteAll(
        params: ScheduleDeleteAllParamsSchemaDto,
        _sender: Caller
    ): Promise<ScheduleDeleteAllResponse> {
        const {shellyID} = params;
        await this.callDevice(shellyID, 'Schedule.DeleteAll', {});
        return {success: true};
    }
}
