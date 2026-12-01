// XMOD.* — extension module configuration via signed JWS.

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {XMOD_DESCRIBE} from '../../../../../types/api/xmod';
import {
    XmodApplyProductJwsParamsSchemaDto,
    XmodGetInfoParamsSchemaDto,
    XmodGetProductJwsParamsSchemaDto
} from '../../../../../types/api/xmod.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class XmodComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('xmod', {set_config_methods: false, auto_apply_config: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return XMOD_DESCRIBE;
    }

    @Component.Expose('ApplyProductJWS', {
        params: XmodApplyProductJwsParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async applyProductJWS(v: XmodApplyProductJwsParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('XMOD.ApplyProductJWS', () =>
            device.sendRPC('XMOD.ApplyProductJWS', {jws: v.jws})
        );
    }

    @Component.Expose('GetProductJWS', {
        params: XmodGetProductJwsParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async getProductJWS(v: XmodGetProductJwsParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('XMOD.GetProductJWS', () =>
            device.sendRPC('XMOD.GetProductJWS', {})
        );
    }

    @Component.Expose('GetInfo', {params: XmodGetInfoParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async getInfo(v: XmodGetInfoParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('XMOD.GetInfo', () =>
            device.sendRPC('XMOD.GetInfo', {})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
