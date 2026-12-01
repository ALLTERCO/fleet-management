import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {composeTrvTimespec as composeTrvTimespecPure} from '../../../../../platform/rpc/utils/cron';
import {assertFirmwareMethodAllowed} from '../../../../../platform/rpc/utils/firmwareMethodGuard';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {
    TRV_DESCRIBE,
    TRV_SCHEDULE_UPDATE_PARAMS_SCHEMA,
    type TrvScheduleUpdateParams,
    type TrvShellyIdParams
} from '../../../../../types/api/trv';
import {
    TrvCallParamsSchemaDto,
    TrvFlagParamsSchemaDto,
    TrvGetConfigParamsSchemaDto,
    TrvGetRemoteDeviceInfoParamsSchemaDto,
    TrvGetStatusParamsSchemaDto,
    TrvPairingCompleteParamsSchemaDto,
    TrvScheduleAddParamsSchemaDto,
    TrvScheduleListParamsSchemaDto,
    TrvScheduleRemoveParamsSchemaDto,
    TrvSetBoostParamsSchemaDto,
    TrvSetConfigParamsSchemaDto,
    TrvSetExternalTemperatureParamsSchemaDto,
    TrvSetOverrideParamsSchemaDto,
    TrvSetPositionParamsSchemaDto,
    TrvSetTargetParamsSchemaDto,
    TrvShellyIdWithThermostatSchemaDto,
    TrvShowMessageParamsSchemaDto,
    TrvUpdateFirmwareParamsSchemaDto
} from '../../../../../types/api/trv.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

function normalizeThermostatId(thermostatId: number | undefined): number {
    if (thermostatId === undefined) return 0;
    if (!Number.isInteger(thermostatId) || thermostatId < 0) {
        throw RpcError.InvalidParams(
            'thermostatId must be a non-negative integer (default 0)'
        );
    }
    return thermostatId;
}

function composeTrvTimespec(
    hour: number,
    minute: number,
    days?: number[]
): string {
    try {
        return composeTrvTimespecPure(hour, minute, days);
    } catch (err: unknown) {
        throw RpcError.InvalidParams(
            err instanceof Error ? err.message : String(err)
        );
    }
}

async function bluTrvPassthroughById(
    deviceRpc: DevicesDeviceRpcFacade,
    label: string,
    shellyMethod: string,
    v: TrvShellyIdParams
) {
    const device = deviceRpc.getDeviceOrThrow(v.shellyID);
    return deviceRpc.wrapDeviceRpc(label, () =>
        device.sendRPC(shellyMethod, {id: v.id})
    );
}

@Injectable()
export default class TrvComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('trv', {set_config_methods: false, auto_apply_config: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return TRV_DESCRIBE;
    }

    @Component.Expose('GetConfig', {params: TrvGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: TrvGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Trv.GetConfig', () =>
            device.sendRPC('BluTrv.GetConfig', {id: v.id})
        );
    }

    @Component.Expose('GetStatus', {params: TrvGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: TrvGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Trv.GetStatus', () =>
            device.sendRPC('BluTrv.GetStatus', {id: v.id})
        );
    }

    @Component.Expose('GetRemoteConfig', {params: TrvGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async getRemoteConfig(v: TrvGetConfigParamsSchemaDto) {
        return bluTrvPassthroughById(
            this.deviceRpc,
            'Trv.GetRemoteConfig',
            'BluTrv.GetRemoteConfig',
            v
        );
    }

    @Component.Expose('GetRemoteStatus', {params: TrvGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async getRemoteStatus(v: TrvGetStatusParamsSchemaDto) {
        return bluTrvPassthroughById(
            this.deviceRpc,
            'Trv.GetRemoteStatus',
            'BluTrv.GetRemoteStatus',
            v
        );
    }

    @Component.Expose('GetRemoteDeviceInfo', {
        params: TrvGetRemoteDeviceInfoParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async getRemoteDeviceInfo(v: TrvGetRemoteDeviceInfoParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Trv.GetRemoteDeviceInfo', () =>
            device.sendRPC('BluTrv.GetRemoteDeviceInfo', {id: v.id})
        );
    }

    @Component.Expose('SetConfig', {params: TrvSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async setTrvConfig(v: TrvSetConfigParamsSchemaDto) {
        if (Object.keys(v.config).length === 0) {
            throw RpcError.InvalidParams(
                'config must be a non-empty plain object'
            );
        }
        if ('name' in v.config) {
            const n = v.config.name;
            if (n !== null && (typeof n !== 'string' || n.length === 0)) {
                throw RpcError.InvalidParams(
                    'config.name must be a non-empty string or null to clear'
                );
            }
        }
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Trv.SetConfig', () =>
            device.sendRPC('BluTrv.SetConfig', {id: v.id, config: v.config})
        );
    }

    @Component.Expose('CheckForUpdates', {params: TrvGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async checkForUpdates(v: TrvGetConfigParamsSchemaDto) {
        return bluTrvPassthroughById(
            this.deviceRpc,
            'Trv.CheckForUpdates',
            'BluTrv.CheckForUpdates',
            v
        );
    }

    @Component.Expose('UpdateFirmware', {
        params: TrvUpdateFirmwareParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async updateFirmware(v: TrvUpdateFirmwareParamsSchemaDto) {
        const payload: Record<string, unknown> = {id: v.id};
        if (v.bootloader !== undefined) payload.bootloader = v.bootloader;
        if (v.url !== undefined) payload.url = v.url;
        assertFirmwareMethodAllowed('BluTrv.UpdateFirmware', payload);
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Trv.UpdateFirmware', () =>
            device.sendRPC('BluTrv.UpdateFirmware', payload)
        );
    }

    @Component.Expose('Delete', {params: TrvGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'delete', (p) => p?.shellyID)
    async delete(v: TrvGetConfigParamsSchemaDto) {
        return bluTrvPassthroughById(
            this.deviceRpc,
            'Trv.Delete',
            'BluTrv.Delete',
            v
        );
    }

    @Component.Expose('Call', {params: TrvCallParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async callTrv(params: TrvCallParamsSchemaDto) {
        const v = params;
        assertFirmwareMethodAllowed(v.method, v.params);
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Trv.Call', () =>
            device.sendRPC('BluTrv.Call', {
                id: v.id,
                method: v.method,
                params: v.params ?? {}
            })
        );
    }

    @Component.Expose('GetRemoteTrvConfig', {
        params: TrvShellyIdWithThermostatSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async getRemoteTrvConfig(params: TrvShellyIdWithThermostatSchemaDto) {
        const v = params;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        const tId = normalizeThermostatId(v.thermostatId);
        return this.deviceRpc.wrapDeviceRpc('Trv.GetRemoteTrvConfig', () =>
            device.sendRPC('BluTrv.Call', {
                id: v.id,
                method: 'Trv.GetConfig',
                params: {id: tId}
            })
        );
    }

    @Component.Expose('GetRemoteTrvStatus', {
        params: TrvShellyIdWithThermostatSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async getRemoteTrvStatus(params: TrvShellyIdWithThermostatSchemaDto) {
        const v = params;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        const tId = normalizeThermostatId(v.thermostatId);
        return this.deviceRpc.wrapDeviceRpc('Trv.GetRemoteTrvStatus', () =>
            device.sendRPC('BluTrv.Call', {
                id: v.id,
                method: 'Trv.GetStatus',
                params: {id: tId}
            })
        );
    }

    @Component.Expose('SetTarget', {params: TrvSetTargetParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async setTarget(params: TrvSetTargetParamsSchemaDto) {
        const v = params;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        const tId = normalizeThermostatId(v.thermostatId);
        return this.deviceRpc.wrapDeviceRpc('Trv.SetTarget', () =>
            device.sendRPC('BluTrv.Call', {
                id: v.id,
                method: 'Trv.SetTarget',
                params: {id: tId, target_C: v.target_C}
            })
        );
    }

    @Component.Expose('Calibrate', {params: TrvShellyIdWithThermostatSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async calibrate(params: TrvShellyIdWithThermostatSchemaDto) {
        const v = params;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        const tId = normalizeThermostatId(v.thermostatId);
        return this.deviceRpc.wrapDeviceRpc('Trv.Calibrate', () =>
            device.sendRPC('BluTrv.Call', {
                id: v.id,
                method: 'Trv.Calibrate',
                params: {id: tId}
            })
        );
    }

    @Component.Expose('SetBoost', {params: TrvSetBoostParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async setBoost(params: TrvSetBoostParamsSchemaDto) {
        const v = params;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        const tId = normalizeThermostatId(v.thermostatId);
        const inner: Record<string, unknown> = {id: tId};
        if (v.duration !== undefined) inner.duration = v.duration;
        return this.deviceRpc.wrapDeviceRpc('Trv.SetBoost', () =>
            device.sendRPC('BluTrv.Call', {
                id: v.id,
                method: 'Trv.SetBoost',
                params: inner
            })
        );
    }

    @Component.Expose('ClearBoost', {
        params: TrvShellyIdWithThermostatSchemaDto
    })
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async clearBoost(params: TrvShellyIdWithThermostatSchemaDto) {
        const v = params;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        const tId = normalizeThermostatId(v.thermostatId);
        return this.deviceRpc.wrapDeviceRpc('Trv.ClearBoost', () =>
            device.sendRPC('BluTrv.Call', {
                id: v.id,
                method: 'Trv.ClearBoost',
                params: {id: tId}
            })
        );
    }

    @Component.Expose('SetOverride', {params: TrvSetOverrideParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async setOverride(params: TrvSetOverrideParamsSchemaDto) {
        const v = params;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        const tId = normalizeThermostatId(v.thermostatId);
        return this.deviceRpc.wrapDeviceRpc('Trv.SetOverride', () =>
            device.sendRPC('BluTrv.Call', {
                id: v.id,
                method: 'Trv.SetOverride',
                params: {id: tId, target_C: v.target_C, duration: v.duration}
            })
        );
    }

    @Component.Expose('ClearOverride', {
        params: TrvShellyIdWithThermostatSchemaDto
    })
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async clearOverride(params: TrvShellyIdWithThermostatSchemaDto) {
        const v = params;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        const tId = normalizeThermostatId(v.thermostatId);
        return this.deviceRpc.wrapDeviceRpc('Trv.ClearOverride', () =>
            device.sendRPC('BluTrv.Call', {
                id: v.id,
                method: 'Trv.ClearOverride',
                params: {id: tId}
            })
        );
    }

    @Component.Expose('SetExternalTemperature', {
        params: TrvSetExternalTemperatureParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async setExternalTemperature(
        params: TrvSetExternalTemperatureParamsSchemaDto
    ) {
        const v = params;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        const tId = normalizeThermostatId(v.thermostatId);
        const inner: Record<string, unknown> = {id: tId};
        if (v.t_C !== undefined) inner.t_C = v.t_C;
        return this.deviceRpc.wrapDeviceRpc('Trv.SetExternalTemperature', () =>
            device.sendRPC('BluTrv.Call', {
                id: v.id,
                method: 'Trv.SetExternalTemperature',
                params: inner
            })
        );
    }

    @Component.Expose('SetPosition', {params: TrvSetPositionParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async setPosition(params: TrvSetPositionParamsSchemaDto) {
        const v = params;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        const tId = normalizeThermostatId(v.thermostatId);
        return this.deviceRpc.wrapDeviceRpc('Trv.SetPosition', () =>
            device.sendRPC('BluTrv.Call', {
                id: v.id,
                method: 'Trv.SetPosition',
                params: {id: tId, pos: v.pos}
            })
        );
    }

    @Component.Expose('SetFlag', {params: TrvFlagParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async setFlag(params: TrvFlagParamsSchemaDto) {
        const v = params;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        const tId = normalizeThermostatId(v.thermostatId);
        return this.deviceRpc.wrapDeviceRpc('Trv.SetFlag', () =>
            device.sendRPC('BluTrv.Call', {
                id: v.id,
                method: 'Trv.SetFlag',
                params: {id: tId, flag: v.flag}
            })
        );
    }

    @Component.Expose('ClearFlag', {params: TrvFlagParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async clearFlag(params: TrvFlagParamsSchemaDto) {
        const v = params;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        const tId = normalizeThermostatId(v.thermostatId);
        return this.deviceRpc.wrapDeviceRpc('Trv.ClearFlag', () =>
            device.sendRPC('BluTrv.Call', {
                id: v.id,
                method: 'Trv.ClearFlag',
                params: {id: tId, flag: v.flag}
            })
        );
    }

    @Component.Expose('ShowMessage', {params: TrvShowMessageParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async showMessage(params: TrvShowMessageParamsSchemaDto) {
        const v = params;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        const tId = normalizeThermostatId(v.thermostatId);
        return this.deviceRpc.wrapDeviceRpc('Trv.ShowMessage', () =>
            device.sendRPC('BluTrv.Call', {
                id: v.id,
                method: 'Trv.ShowMessage',
                params: {id: tId, message: v.message}
            })
        );
    }

    @Component.Expose('PairingComplete', {
        params: TrvPairingCompleteParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async pairingComplete(params: TrvPairingCompleteParamsSchemaDto) {
        const v = params;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        const tId = normalizeThermostatId(v.thermostatId);
        return this.deviceRpc.wrapDeviceRpc('Trv.PairingComplete', () =>
            device.sendRPC('BluTrv.Call', {
                id: v.id,
                method: 'Trv.PairingComplete',
                params: {id: tId, success: v.success}
            })
        );
    }

    @Component.Expose('Schedule.List', {params: TrvScheduleListParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async listSchedule(params: TrvScheduleListParamsSchemaDto) {
        const v = params;
        const tId = normalizeThermostatId(v.thermostatId);
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Trv.Schedule.List', async () => {
            const result = await device.sendRPC('BluTrv.Call', {
                id: v.id,
                method: 'Trv.ListScheduleRules',
                params: {id: tId}
            });
            return {rules: result?.rules ?? []};
        });
    }

    @Component.Expose('Schedule.Add', {params: TrvScheduleAddParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async addSchedule(params: TrvScheduleAddParamsSchemaDto) {
        const v = params;
        const tId = normalizeThermostatId(v.thermostatId);
        const timespec = composeTrvTimespec(v.hour, v.minute, v.days);
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Trv.Schedule.Add', () =>
            device.sendRPC('BluTrv.Call', {
                id: v.id,
                method: 'Trv.AddScheduleRule',
                params: {
                    id: tId,
                    rule: {
                        enable: v.enable ?? true,
                        timespec,
                        target_C: v.target_C
                    }
                }
            })
        );
    }

    @Component.Expose('Schedule.Update')
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async updateSchedule(params: unknown) {
        const v = validateOrThrow<TrvScheduleUpdateParams>(
            params,
            TRV_SCHEDULE_UPDATE_PARAMS_SCHEMA
        );
        const tId = normalizeThermostatId(v.thermostatId);
        const rule: Record<string, any> = {};
        if (typeof v.enable === 'boolean') rule.enable = v.enable;
        if (typeof v.target_C === 'number') rule.target_C = v.target_C;
        if (typeof v.hour === 'number' || typeof v.minute === 'number') {
            if (typeof v.hour !== 'number' || typeof v.minute !== 'number') {
                throw RpcError.InvalidParams(
                    'hour and minute must be provided together when updating time'
                );
            }
            rule.timespec = composeTrvTimespec(v.hour, v.minute, v.days);
        }
        if (Object.keys(rule).length === 0) {
            throw RpcError.InvalidParams(
                'Nothing to update; provide at least one of enable, target_C, or hour+minute'
            );
        }
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Trv.Schedule.Update', () =>
            device.sendRPC('BluTrv.Call', {
                id: v.id,
                method: 'Trv.UpdateScheduleRule',
                params: {id: tId, rule_id: v.ruleId, rule}
            })
        );
    }

    @Component.Expose('Schedule.Remove', {
        params: TrvScheduleRemoveParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'delete', (p) => p?.shellyID)
    async removeSchedule(params: TrvScheduleRemoveParamsSchemaDto) {
        const v = params;
        const tId = normalizeThermostatId(v.thermostatId);
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Trv.Schedule.Remove', () =>
            device.sendRPC('BluTrv.Call', {
                id: v.id,
                method: 'Trv.RemoveScheduleRule',
                params: {id: tId, rule_id: v.ruleId}
            })
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
