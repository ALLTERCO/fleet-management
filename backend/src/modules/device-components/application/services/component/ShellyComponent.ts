// Shelly.* — device admin / identity / lifecycle methods (Gen2+).

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {assertFirmwareMethodAllowed} from '../../../../../platform/rpc/utils/firmwareMethodGuard';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {
    SHELLY_DESCRIBE,
    SHELLY_UPDATE_PARAMS_SCHEMA,
    type ShellyUpdateParams
} from '../../../../../types/api/shelly';
import {
    ShellyCheckForUpdateParamsSchemaDto,
    ShellyDetectLocationParamsSchemaDto,
    ShellyFactoryResetParamsSchemaDto,
    ShellyGetComponentsParamsSchemaDto,
    ShellyGetConfigParamsSchemaDto,
    ShellyGetDeviceInfoParamsSchemaDto,
    ShellyGetStatusParamsSchemaDto,
    ShellyListMethodsParamsSchemaDto,
    ShellyListProfilesParamsSchemaDto,
    ShellyListTimezonesParamsSchemaDto,
    ShellyRebootParamsSchemaDto,
    ShellyResetAuthCodeParamsSchemaDto,
    ShellyResetWifiConfigParamsSchemaDto,
    ShellySetAuthParamsSchemaDto,
    ShellySetProfileParamsSchemaDto
} from '../../../../../types/api/shelly.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class ShellyComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('shelly', {set_config_methods: false, auto_apply_config: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return SHELLY_DESCRIBE;
    }

    // ── Lifecycle ────────────────────────────────────────────────────

    @Component.Expose('Reboot', {params: ShellyRebootParamsSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async reboot(v: ShellyRebootParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Shelly.Reboot', () =>
            device.sendRPC('Shelly.Reboot', {})
        );
    }

    @Component.Expose('FactoryReset', {
        params: ShellyFactoryResetParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async factoryReset(v: ShellyFactoryResetParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Shelly.FactoryReset', () =>
            device.sendRPC('Shelly.FactoryReset', {})
        );
    }

    @Component.Expose('CheckForUpdate', {
        params: ShellyCheckForUpdateParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async checkForUpdate(v: ShellyCheckForUpdateParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Shelly.CheckForUpdate', () =>
            device.sendRPC('Shelly.CheckForUpdate', {})
        );
    }

    @Component.Expose('Update')
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async update(params: unknown) {
        const v = validateOrThrow<ShellyUpdateParams>(
            params,
            SHELLY_UPDATE_PARAMS_SCHEMA
        );
        if (v.stage !== undefined && v.url !== undefined) {
            throw RpcError.InvalidParams(
                'Shelly.Update: pass exactly one of stage or url'
            );
        }
        const payload = v.stage !== undefined ? {stage: v.stage} : {url: v.url};
        assertFirmwareMethodAllowed('Shelly.Update', payload);
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Shelly.Update', () =>
            device.sendRPC('Shelly.Update', payload)
        );
    }

    @Component.Expose('SetProfile', {params: ShellySetProfileParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async setProfile(v: ShellySetProfileParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Shelly.SetProfile', () =>
            device.sendRPC('Shelly.SetProfile', {name: v.name})
        );
    }

    @Component.Expose('ListProfiles', {
        params: ShellyListProfilesParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async listProfiles(v: ShellyListProfilesParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Shelly.ListProfiles', () =>
            device.sendRPC('Shelly.ListProfiles', {})
        );
    }

    // ── Identity / diagnostics ───────────────────────────────────────

    @Component.Expose('GetDeviceInfo', {
        params: ShellyGetDeviceInfoParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async getDeviceInfo(v: ShellyGetDeviceInfoParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Shelly.GetDeviceInfo', () =>
            device.sendRPC('Shelly.GetDeviceInfo', {ident: v.ident})
        );
    }

    @Component.Expose('GetStatus', {params: ShellyGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: ShellyGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Shelly.GetStatus', () =>
            device.sendRPC('Shelly.GetStatus', {})
        );
    }

    @Component.Expose('GetConfig', {params: ShellyGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: ShellyGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Shelly.GetConfig', () =>
            device.sendRPC('Shelly.GetConfig', {})
        );
    }

    @Component.Expose('GetComponents', {
        params: ShellyGetComponentsParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async getComponents(v: ShellyGetComponentsParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Shelly.GetComponents', () =>
            device.sendRPC('Shelly.GetComponents', {
                offset: v.offset,
                include: v.include,
                dynamic_only: v.dynamic_only,
                keys: v.keys
            })
        );
    }

    @Component.Expose('ListMethods', {params: ShellyListMethodsParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcListMethods(v: ShellyListMethodsParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Shelly.ListMethods', () =>
            device.sendRPC('Shelly.ListMethods', {})
        );
    }

    @Component.Expose('DetectLocation', {
        params: ShellyDetectLocationParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async detectLocation(v: ShellyDetectLocationParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Shelly.DetectLocation', () =>
            device.sendRPC('Shelly.DetectLocation', {})
        );
    }

    @Component.Expose('ListTimezones', {
        params: ShellyListTimezonesParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async listTimezones(v: ShellyListTimezonesParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Shelly.ListTimezones', () =>
            device.sendRPC('Shelly.ListTimezones', {})
        );
    }

    @Component.Expose('ResetWiFiConfig', {
        params: ShellyResetWifiConfigParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async resetWiFiConfig(v: ShellyResetWifiConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Shelly.ResetWiFiConfig', () =>
            device.sendRPC('Shelly.ResetWiFiConfig', {})
        );
    }

    @Component.Expose('SetAuth', {params: ShellySetAuthParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async setAuth(v: ShellySetAuthParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Shelly.SetAuth', () =>
            device.sendRPC('Shelly.SetAuth', {
                user: v.user,
                realm: v.realm,
                ha1: v.ha1
            })
        );
    }

    @Component.Expose('ResetAuthCode', {
        params: ShellyResetAuthCodeParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async resetAuthCode(v: ShellyResetAuthCodeParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('Shelly.ResetAuthCode', () =>
            device.sendRPC('Shelly.ResetAuthCode', {})
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
