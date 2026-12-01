import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {UI_DESCRIBE} from '../../../../../types/api/ui';
import {
    UiPlugSetConfigParamsSchemaDto,
    UiScreenSetParamsSchemaDto,
    UiSetConfigParamsSchemaDto,
    UiShellyOnlyParamsSchemaDto,
    UiSwipeParamsSchemaDto,
    UiTapParamsSchemaDto
} from '../../../../../types/api/ui.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class UiComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('ui', {set_config_methods: false, auto_apply_config: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return UI_DESCRIBE;
    }

    @Component.Expose('GetConfig', {params: UiShellyOnlyParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: UiShellyOnlyParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Ui.GetConfig', () =>
            device.sendRPC('Ui.GetConfig', {})
        );
    }

    @Component.Expose('GetStatus', {params: UiShellyOnlyParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: UiShellyOnlyParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Ui.GetStatus', () =>
            device.sendRPC('Ui.GetStatus', {})
        );
    }

    @Component.Expose('ListAvailable', {params: UiShellyOnlyParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcListAvailable(v: UiShellyOnlyParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Ui.ListAvailable', () =>
            device.sendRPC('Ui.ListAvailable', {})
        );
    }

    @Component.Expose('Plug.SetConfig', {
        params: UiPlugSetConfigParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async setPlugConfig(v: UiPlugSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Ui.Plug.SetConfig', () =>
            device.sendRPC(`${v.component}.SetConfig`, {config: v.config})
        );
    }

    @Component.Expose('SetConfig', {params: UiSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async setUiConfig(v: UiSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Ui.SetConfig', () =>
            device.sendRPC('Ui.SetConfig', {config: v.config})
        );
    }

    @Component.Expose('Screen.Set', {params: UiScreenSetParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async screenSet(v: UiScreenSetParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Ui.Screen.Set', () =>
            device.sendRPC('Ui.Screen.Set', {on: v.on})
        );
    }

    @Component.Expose('Swipe', {params: UiSwipeParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async swipe(v: UiSwipeParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Ui.Swipe', () =>
            device.sendRPC('Ui.Swipe', {direction: v.direction})
        );
    }

    @Component.Expose('Tap', {params: UiTapParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async tap(v: UiTapParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Ui.Tap', () =>
            device.sendRPC('Ui.Tap', {})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
