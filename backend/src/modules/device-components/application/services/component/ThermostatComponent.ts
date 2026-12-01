import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {
    THERMOSTAT_DESCRIBE,
    THERMOSTAT_SCHEDULE_UPDATE_RULE_PARAMS_SCHEMA,
    type ThermostatScheduleUpdateRuleParams
} from '../../../../../types/api/thermostat';
import {
    ThermostatCreateParamsSchemaDto,
    ThermostatDebugSetSensorTemperatureParamsSchemaDto,
    ThermostatScheduleCreateProfileParamsSchemaDto,
    ThermostatScheduleCreateRuleParamsSchemaDto,
    ThermostatScheduleDeleteRuleParamsSchemaDto,
    ThermostatScheduleListRulesParamsSchemaDto,
    ThermostatScheduleProfileIdParamsSchemaDto,
    ThermostatScheduleRenameProfileParamsSchemaDto,
    ThermostatScheduleSetConfigParamsSchemaDto,
    ThermostatSetConfigParamsSchemaDto,
    ThermostatShellyIdParamsSchemaDto,
    ThermostatStepTargetParamsSchemaDto
} from '../../../../../types/api/thermostat.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class ThermostatComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('thermostat', {
            set_config_methods: false,
            auto_apply_config: false
        });
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return THERMOSTAT_DESCRIBE;
    }

    @Component.Expose('GetConfig', {params: ThermostatShellyIdParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: ThermostatShellyIdParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Thermostat.GetConfig', () =>
            device.sendRPC('Thermostat.GetConfig', {id: v.id})
        );
    }

    @Component.Expose('GetStatus', {params: ThermostatShellyIdParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: ThermostatShellyIdParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Thermostat.GetStatus', () =>
            device.sendRPC('Thermostat.GetStatus', {id: v.id})
        );
    }

    @Component.Expose('IncreaseTargetTemperature', {
        params: ThermostatStepTargetParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async increaseTarget(v: ThermostatStepTargetParamsSchemaDto) {
        const payload: Record<string, unknown> = {id: v.id};
        if (v.delta !== undefined) payload.delta = v.delta;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc(
            'Thermostat.IncreaseTargetTemperature',
            () =>
                device.sendRPC('Thermostat.IncreaseTargetTemperature', payload)
        );
    }

    @Component.Expose('DecreaseTargetTemperature', {
        params: ThermostatStepTargetParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async decreaseTarget(v: ThermostatStepTargetParamsSchemaDto) {
        const payload: Record<string, unknown> = {id: v.id};
        if (v.delta !== undefined) payload.delta = v.delta;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc(
            'Thermostat.DecreaseTargetTemperature',
            () =>
                device.sendRPC('Thermostat.DecreaseTargetTemperature', payload)
        );
    }

    @Component.Expose('Create', {params: ThermostatCreateParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async create(v: ThermostatCreateParamsSchemaDto) {
        const payload: Record<string, unknown> = {};
        if (v.config !== undefined) payload.config = v.config;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Thermostat.Create', () =>
            device.sendRPC('Thermostat.Create', payload)
        );
    }

    @Component.Expose('Delete', {params: ThermostatShellyIdParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async delete(v: ThermostatShellyIdParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Thermostat.Delete', () =>
            device.sendRPC('Thermostat.Delete', {id: v.id})
        );
    }

    @Component.Expose('SetConfig', {params: ThermostatSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: ThermostatSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Thermostat.SetConfig', () =>
            device.sendRPC('Thermostat.SetConfig', {id: v.id, config: v.config})
        );
    }

    @Component.Expose('Schedule.SetConfig', {
        params: ThermostatScheduleSetConfigParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async setScheduleConfig(v: ThermostatScheduleSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc(
            'Thermostat.Schedule.SetConfig',
            () =>
                device.sendRPC('Thermostat.Schedule.SetConfig', {
                    id: v.id,
                    config: {enable: v.enable}
                })
        );
    }

    @Component.Expose('Schedule.ListProfiles', {
        params: ThermostatShellyIdParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async listScheduleProfiles(v: ThermostatShellyIdParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc(
            'Thermostat.Schedule.ListProfiles',
            () => device.sendRPC('Thermostat.Schedule.ListProfiles', {id: v.id})
        );
    }

    @Component.Expose('Schedule.AddProfile', {
        params: ThermostatScheduleCreateProfileParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async addScheduleProfile(
        v: ThermostatScheduleCreateProfileParamsSchemaDto
    ) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc(
            'Thermostat.Schedule.AddProfile',
            () =>
                device.sendRPC('Thermostat.Schedule.AddProfile', {
                    id: v.id,
                    name: v.name
                })
        );
    }

    @Component.Expose('Schedule.ListRules', {
        params: ThermostatScheduleListRulesParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async listScheduleRules(v: ThermostatScheduleListRulesParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc(
            'Thermostat.Schedule.ListRules',
            () =>
                device.sendRPC('Thermostat.Schedule.ListRules', {
                    id: v.id,
                    profile_id: v.profile_id
                })
        );
    }

    @Component.Expose('Schedule.AddRule', {
        params: ThermostatScheduleCreateRuleParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async addScheduleRule(v: ThermostatScheduleCreateRuleParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Thermostat.Schedule.AddRule', () =>
            device.sendRPC('Thermostat.Schedule.AddRule', {
                id: v.id,
                profile_id: v.profile_id,
                hour: v.hour,
                minute: v.minute,
                target_C: v.target_C,
                enable: v.enable ?? true
            })
        );
    }

    @Component.Expose('Schedule.DeleteRule', {
        params: ThermostatScheduleDeleteRuleParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async deleteScheduleRule(v: ThermostatScheduleDeleteRuleParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc(
            'Thermostat.Schedule.DeleteRule',
            () =>
                device.sendRPC('Thermostat.Schedule.DeleteRule', {
                    id: v.id,
                    rule_id: v.ruleId
                })
        );
    }

    @Component.Expose('Schedule.CreateProfile', {
        params: ThermostatScheduleCreateProfileParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async createScheduleProfile(
        v: ThermostatScheduleCreateProfileParamsSchemaDto
    ) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc(
            'Thermostat.Schedule.CreateProfile',
            () =>
                device.sendRPC('Thermostat.Schedule.CreateProfile', {
                    id: v.id,
                    name: v.name
                })
        );
    }

    @Component.Expose('Schedule.RenameProfile', {
        params: ThermostatScheduleRenameProfileParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async renameScheduleProfile(
        v: ThermostatScheduleRenameProfileParamsSchemaDto
    ) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc(
            'Thermostat.Schedule.RenameProfile',
            () =>
                device.sendRPC('Thermostat.Schedule.RenameProfile', {
                    id: v.id,
                    profile_id: v.profile_id,
                    name: v.name
                })
        );
    }

    @Component.Expose('Schedule.DeleteProfile', {
        params: ThermostatScheduleProfileIdParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async deleteScheduleProfile(v: ThermostatScheduleProfileIdParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc(
            'Thermostat.Schedule.DeleteProfile',
            () =>
                device.sendRPC('Thermostat.Schedule.DeleteProfile', {
                    id: v.id,
                    profile_id: v.profile_id
                })
        );
    }

    @Component.Expose('Schedule.CreateRule', {
        params: ThermostatScheduleCreateRuleParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async createScheduleRule(v: ThermostatScheduleCreateRuleParamsSchemaDto) {
        const payload: Record<string, unknown> = {
            id: v.id,
            profile_id: v.profile_id,
            hour: v.hour,
            minute: v.minute,
            target_C: v.target_C
        };
        if (v.enable !== undefined) payload.enable = v.enable;
        if (v.days !== undefined) payload.days = v.days;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc(
            'Thermostat.Schedule.CreateRule',
            () => device.sendRPC('Thermostat.Schedule.CreateRule', payload)
        );
    }

    @Component.Expose('Schedule.UpdateRule')
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async updateScheduleRule(params: unknown) {
        const v = validateOrThrow<ThermostatScheduleUpdateRuleParams>(
            params,
            THERMOSTAT_SCHEDULE_UPDATE_RULE_PARAMS_SCHEMA
        );
        const payload: Record<string, unknown> = {
            id: v.id,
            rule_id: v.rule_id
        };
        if (v.hour !== undefined) payload.hour = v.hour;
        if (v.minute !== undefined) payload.minute = v.minute;
        if (v.target_C !== undefined) payload.target_C = v.target_C;
        if (v.enable !== undefined) payload.enable = v.enable;
        if (v.days !== undefined) payload.days = v.days;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc(
            'Thermostat.Schedule.UpdateRule',
            () => device.sendRPC('Thermostat.Schedule.UpdateRule', payload)
        );
    }

    @Component.Expose('Schedule.ChangeRule')
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async changeScheduleRule(params: unknown) {
        const v = validateOrThrow<ThermostatScheduleUpdateRuleParams>(
            params,
            THERMOSTAT_SCHEDULE_UPDATE_RULE_PARAMS_SCHEMA
        );
        const payload: Record<string, unknown> = {
            id: v.id,
            rule_id: v.rule_id
        };
        if (v.hour !== undefined) payload.hour = v.hour;
        if (v.minute !== undefined) payload.minute = v.minute;
        if (v.target_C !== undefined) payload.target_C = v.target_C;
        if (v.enable !== undefined) payload.enable = v.enable;
        if (v.days !== undefined) payload.days = v.days;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc(
            'Thermostat.Schedule.ChangeRule',
            () => device.sendRPC('Thermostat.Schedule.ChangeRule', payload)
        );
    }

    @Component.Expose('Schedule.DeleteAllRules', {
        params: ThermostatScheduleProfileIdParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async deleteAllScheduleRules(
        v: ThermostatScheduleProfileIdParamsSchemaDto
    ) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc(
            'Thermostat.Schedule.DeleteAllRules',
            () =>
                device.sendRPC('Thermostat.Schedule.DeleteAllRules', {
                    id: v.id,
                    profile_id: v.profile_id
                })
        );
    }

    @Component.Expose('Debug_SetSensorTemperature', {
        params: ThermostatDebugSetSensorTemperatureParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async debugSetSensorTemperature(
        v: ThermostatDebugSetSensorTemperatureParamsSchemaDto
    ) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc(
            'Thermostat.Debug_SetSensorTemperature',
            () =>
                device.sendRPC('Thermostat.Debug_SetSensorTemperature', {
                    id: v.id,
                    t_C: v.t_C
                })
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
