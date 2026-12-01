// EM.* — triphase energy meter.

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {EM_DESCRIBE} from '../../../../../types/api/em';
import {
    EmGetConfigParamsSchemaDto,
    EmGetCtTypesParamsSchemaDto,
    EmGetStatusParamsSchemaDto,
    EmPhaseToPhaseCalibParamsSchemaDto,
    EmPhaseToPhaseCalibResetParamsSchemaDto,
    EmSetConfigParamsSchemaDto
} from '../../../../../types/api/em.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class EmComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('em', {set_config_methods: false, auto_apply_config: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return EM_DESCRIBE;
    }

    @Component.Expose('SetConfig', {params: EmSetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: EmSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('EM.SetConfig', () =>
            device.sendRPC('EM.SetConfig', {id: v.id, config: v.config})
        );
    }

    @Component.Expose('GetConfig', {params: EmGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: EmGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('EM.GetConfig', () =>
            device.sendRPC('EM.GetConfig', {id: v.id})
        );
    }

    @Component.Expose('GetStatus', {params: EmGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: EmGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('EM.GetStatus', () =>
            device.sendRPC('EM.GetStatus', {id: v.id})
        );
    }

    @Component.Expose('GetCTTypes', {params: EmGetCtTypesParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async getCTTypes(v: EmGetCtTypesParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('EM.GetCTTypes', () =>
            device.sendRPC('EM.GetCTTypes', {id: v.id})
        );
    }

    @Component.Expose('PhaseToPhaseCalib', {
        params: EmPhaseToPhaseCalibParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async phaseToPhaseCalib(v: EmPhaseToPhaseCalibParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('EM.PhaseToPhaseCalib', () =>
            device.sendRPC('EM.PhaseToPhaseCalib', {
                id: v.id,
                from: v.from,
                to: v.to
            })
        );
    }

    @Component.Expose('PhaseToPhaseCalibReset', {
        params: EmPhaseToPhaseCalibResetParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async phaseToPhaseCalibReset(v: EmPhaseToPhaseCalibResetParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('EM.PhaseToPhaseCalibReset', () =>
            device.sendRPC('EM.PhaseToPhaseCalibReset', {
                id: v.id,
                phase: v.phase
            })
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
