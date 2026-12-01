import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {
    INPUT_CHECK_EXPRESSION_PARAMS_SCHEMA,
    INPUT_DESCRIBE,
    type InputCheckExpressionParams
} from '../../../../../types/api/input';
import {
    InputGetConfigParamsSchemaDto,
    InputGetStatusParamsSchemaDto,
    InputResetCountersParamsSchemaDto,
    InputSetConfigParamsSchemaDto,
    InputTriggerParamsSchemaDto
} from '../../../../../types/api/input.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class InputComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('input', {
            set_config_methods: false,
            auto_apply_config: false,
            // Input.mdx → Notifications. Push events have their own
            // ShellyMessageHandler cases; btn_down/btn_up are
            // notification-only with no state mirror.
            events: [
                {event: 'btn_down'},
                {event: 'btn_up'},
                {event: 'single_push'},
                {event: 'double_push'},
                {event: 'triple_push'},
                {event: 'long_push'}
            ]
        });
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return INPUT_DESCRIBE;
    }

    @Component.Expose('Trigger', {params: InputTriggerParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async trigger(v: InputTriggerParamsSchemaDto) {
        const payload: Record<string, unknown> = {id: v.id};
        if (v.event !== undefined) payload.event = v.event;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Input.Trigger', () =>
            device.sendRPC('Input.Trigger', payload)
        );
    }

    @Component.Expose('SetConfig', {params: InputSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: InputSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Input.SetConfig', () =>
            device.sendRPC('Input.SetConfig', {id: v.id, config: v.config})
        );
    }

    @Component.Expose('ResetCounters', {
        params: InputResetCountersParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async resetCounters(v: InputResetCountersParamsSchemaDto) {
        const payload: Record<string, unknown> = {id: v.id};
        if (v.types !== undefined) payload.types = v.types;
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Input.ResetCounters', () =>
            device.sendRPC('Input.ResetCounters', payload)
        );
    }

    @Component.Expose('GetConfig', {params: InputGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: InputGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Input.GetConfig', () =>
            device.sendRPC('Input.GetConfig', {id: v.id})
        );
    }

    @Component.Expose('GetStatus', {params: InputGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: InputGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Input.GetStatus', () =>
            device.sendRPC('Input.GetStatus', {id: v.id})
        );
    }

    @Component.Expose('CheckExpression')
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async checkExpression(params: unknown) {
        const v = validateOrThrow<InputCheckExpressionParams>(
            params,
            INPUT_CHECK_EXPRESSION_PARAMS_SCHEMA
        );
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Input.CheckExpression', () =>
            device.sendRPC('Input.CheckExpression', {
                expr: v.expr,
                inputs: v.inputs
            })
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
