// Voltmeter.* — voltmeter sensor with optional expression evaluation.

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {
    VOLTMETER_CHECK_EXPRESSION_PARAMS_SCHEMA,
    VOLTMETER_DESCRIBE,
    type VoltmeterCheckExpressionParams
} from '../../../../../types/api/voltmeter';
import {
    VoltmeterGetConfigParamsSchemaDto,
    VoltmeterGetStatusParamsSchemaDto,
    VoltmeterSetConfigParamsSchemaDto
} from '../../../../../types/api/voltmeter.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class VoltmeterComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('voltmeter', {
            set_config_methods: false,
            auto_apply_config: false
        });
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return VOLTMETER_DESCRIBE;
    }

    @Component.Expose('SetConfig', {params: VoltmeterSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: VoltmeterSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Voltmeter.SetConfig', () =>
            device.sendRPC('Voltmeter.SetConfig', {
                id: v.id,
                config: v.config
            })
        );
    }

    @Component.Expose('GetConfig', {params: VoltmeterGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: VoltmeterGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Voltmeter.GetConfig', () =>
            device.sendRPC('Voltmeter.GetConfig', {id: v.id})
        );
    }

    @Component.Expose('GetStatus', {params: VoltmeterGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: VoltmeterGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Voltmeter.GetStatus', () =>
            device.sendRPC('Voltmeter.GetStatus', {id: v.id})
        );
    }

    @Component.Expose('CheckExpression')
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async checkExpression(params: unknown) {
        const v = validateOrThrow<VoltmeterCheckExpressionParams>(
            params,
            VOLTMETER_CHECK_EXPRESSION_PARAMS_SCHEMA
        );
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Voltmeter.CheckExpression', () =>
            device.sendRPC('Voltmeter.CheckExpression', {
                expr: v.expr,
                inputs: v.inputs
            })
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
