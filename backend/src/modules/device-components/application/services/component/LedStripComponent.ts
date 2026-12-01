// LedStrip.* — addressable LED-strip namespace (Pill `ledstrip` mode).

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {
    LEDSTRIP_DESCRIBE,
    LEDSTRIP_LIST_EFFECTS_PARAMS_SCHEMA,
    LEDSTRIP_SET_PARAMS_SCHEMA,
    type LedStripListPagedParams,
    type LedStripSetParams
} from '../../../../../types/api/ledstrip';
import {
    LedstripAddEffectParamsSchemaDto,
    LedstripAddScriptEffectParamsSchemaDto,
    LedstripGetConfigParamsSchemaDto,
    LedstripGetStatusParamsSchemaDto,
    LedstripListPalettesParamsSchemaDto,
    LedstripListProtocolsParamsSchemaDto,
    LedstripNextEffectParamsSchemaDto,
    LedstripRemoveEffectParamsSchemaDto,
    LedstripRemoveScriptEffectParamsSchemaDto,
    LedstripSetConfigParamsSchemaDto
} from '../../../../../types/api/ledstrip.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

function stripShellyID(params: LedStripSetParams): Record<string, unknown> {
    const {shellyID: _ignored, ...rest} = params;
    return rest;
}

@Injectable()
export default class LedStripComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('ledstrip', {
            set_config_methods: false,
            auto_apply_config: false
        });
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return LEDSTRIP_DESCRIBE;
    }

    @Component.Expose('GetConfig', {params: LedstripGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: LedstripGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('LedStrip.GetConfig', () =>
            device.sendRPC('LedStrip.GetConfig', {id: v.id})
        );
    }

    @Component.Expose('SetConfig', {params: LedstripSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: LedstripSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('LedStrip.SetConfig', () =>
            device.sendRPC('LedStrip.SetConfig', {
                id: v.id,
                config: v.config
            })
        );
    }

    @Component.Expose('GetStatus', {params: LedstripGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: LedstripGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('LedStrip.GetStatus', () =>
            device.sendRPC('LedStrip.GetStatus', {id: v.id})
        );
    }

    @Component.Expose('Set')
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSet(params: unknown) {
        const v = validateOrThrow<LedStripSetParams>(
            params,
            LEDSTRIP_SET_PARAMS_SCHEMA
        );
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('LedStrip.Set', () =>
            device.sendRPC('LedStrip.Set', stripShellyID(v))
        );
    }

    @Component.Expose('ListAllProtocols', {
        params: LedstripListProtocolsParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcListAllProtocols(v: LedstripListProtocolsParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('LedStrip.ListAllProtocols', () =>
            device.sendRPC('LedStrip.ListAllProtocols', {id: v.id})
        );
    }

    @Component.Expose('ListAllPalettes', {
        params: LedstripListPalettesParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcListAllPalettes(v: LedstripListPalettesParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('LedStrip.ListAllPalettes', () =>
            device.sendRPC('LedStrip.ListAllPalettes', {id: v.id})
        );
    }

    @Component.Expose('ListAllEffects')
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcListAllEffects(params: unknown) {
        const v = validateOrThrow<LedStripListPagedParams>(
            params,
            LEDSTRIP_LIST_EFFECTS_PARAMS_SCHEMA
        );
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('LedStrip.ListAllEffects', () =>
            device.sendRPC('LedStrip.ListAllEffects', {
                id: v.id,
                offset: v.offset ?? 0
            })
        );
    }

    @Component.Expose('AddEffect', {params: LedstripAddEffectParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcAddEffect(v: LedstripAddEffectParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('LedStrip.AddEffect', () =>
            device.sendRPC('LedStrip.AddEffect', {
                id: v.id,
                effect: v.effect
            })
        );
    }

    @Component.Expose('RemoveEffect', {
        params: LedstripRemoveEffectParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcRemoveEffect(v: LedstripRemoveEffectParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('LedStrip.RemoveEffect', () =>
            device.sendRPC('LedStrip.RemoveEffect', {
                id: v.id,
                effect: v.effect
            })
        );
    }

    @Component.Expose('NextEffect', {params: LedstripNextEffectParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcNextEffect(v: LedstripNextEffectParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('LedStrip.NextEffect', () =>
            device.sendRPC('LedStrip.NextEffect', {id: v.id})
        );
    }

    @Component.Expose('AddScriptEffect', {
        params: LedstripAddScriptEffectParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcAddScriptEffect(v: LedstripAddScriptEffectParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('LedStrip.AddScriptEffect', () =>
            device.sendRPC('LedStrip.AddScriptEffect', {
                id: v.id,
                script_id: v.script_id
            })
        );
    }

    @Component.Expose('RemoveScriptEffect', {
        params: LedstripRemoveScriptEffectParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcRemoveScriptEffect(v: LedstripRemoveScriptEffectParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('LedStrip.RemoveScriptEffect', () =>
            device.sendRPC('LedStrip.RemoveScriptEffect', {
                id: v.id,
                script_id: v.script_id
            })
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
