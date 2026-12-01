// MbRtuClient.* — Modbus RTU client (Pro line).

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {
    MBRTUCLIENT_DESCRIBE,
    MBRTUCLIENT_READ_BITS_PARAMS_SCHEMA,
    MBRTUCLIENT_READ_REGS_PARAMS_SCHEMA,
    type MbRtuClientReadBitsParams,
    type MbRtuClientReadRegsParams
} from '../../../../../types/api/mbrtuclient';
import {
    MbrtuclientGetConfigParamsSchemaDto,
    MbrtuclientGetStatusParamsSchemaDto,
    MbrtuclientSetConfigParamsSchemaDto,
    MbrtuclientWriteCoilsParamsSchemaDto,
    MbrtuclientWriteRegsParamsSchemaDto,
    MbrtuclientWriteSingleParamsSchemaDto
} from '../../../../../types/api/mbrtuclient.params.dto';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class MbRtuClientComponent extends Component<any> {
    constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {
        super('mbrtuclient', {
            set_config_methods: false,
            auto_apply_config: false
        });
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return MBRTUCLIENT_DESCRIBE;
    }

    @Component.Expose('SetConfig', {
        params: MbrtuclientSetConfigParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetConfig(v: MbrtuclientSetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('MbRtuClient.SetConfig', () =>
            device.sendRPC('MbRtuClient.SetConfig', {
                id: v.id,
                config: v.config
            })
        );
    }

    @Component.Expose('GetConfig', {
        params: MbrtuclientGetConfigParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: MbrtuclientGetConfigParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('MbRtuClient.GetConfig', () =>
            device.sendRPC('MbRtuClient.GetConfig', {id: v.id})
        );
    }

    @Component.Expose('GetStatus', {
        params: MbrtuclientGetStatusParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: MbrtuclientGetStatusParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('MbRtuClient.GetStatus', () =>
            device.sendRPC('MbRtuClient.GetStatus', {id: v.id})
        );
    }

    @Component.Expose('ReadHoldingRegisters')
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async readHoldingRegisters(params: unknown) {
        const v = validateOrThrow<MbRtuClientReadRegsParams>(
            params,
            MBRTUCLIENT_READ_REGS_PARAMS_SCHEMA
        );
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc(
            'MbRtuClient.ReadHoldingRegisters',
            () =>
                device.sendRPC('MbRtuClient.ReadHoldingRegisters', {
                    id: v.id,
                    sid: v.sid,
                    addr: v.addr,
                    qty: v.qty
                })
        );
    }

    @Component.Expose('ReadInputRegisters')
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async readInputRegisters(params: unknown) {
        const v = validateOrThrow<MbRtuClientReadRegsParams>(
            params,
            MBRTUCLIENT_READ_REGS_PARAMS_SCHEMA
        );
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc(
            'MbRtuClient.ReadInputRegisters',
            () =>
                device.sendRPC('MbRtuClient.ReadInputRegisters', {
                    id: v.id,
                    sid: v.sid,
                    addr: v.addr,
                    qty: v.qty
                })
        );
    }

    @Component.Expose('ReadDiscreteInputs')
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async readDiscreteInputs(params: unknown) {
        const v = validateOrThrow<MbRtuClientReadBitsParams>(
            params,
            MBRTUCLIENT_READ_BITS_PARAMS_SCHEMA
        );
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc(
            'MbRtuClient.ReadDiscreteInputs',
            () =>
                device.sendRPC('MbRtuClient.ReadDiscreteInputs', {
                    id: v.id,
                    sid: v.sid,
                    addr: v.addr,
                    qty: v.qty
                })
        );
    }

    @Component.Expose('ReadCoils')
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async readCoils(params: unknown) {
        const v = validateOrThrow<MbRtuClientReadBitsParams>(
            params,
            MBRTUCLIENT_READ_BITS_PARAMS_SCHEMA
        );
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('MbRtuClient.ReadCoils', () =>
            device.sendRPC('MbRtuClient.ReadCoils', {
                id: v.id,
                sid: v.sid,
                addr: v.addr,
                qty: v.qty
            })
        );
    }

    @Component.Expose('WriteHoldingRegisters', {
        params: MbrtuclientWriteRegsParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async writeHoldingRegisters(v: MbrtuclientWriteRegsParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc(
            'MbRtuClient.WriteHoldingRegisters',
            () =>
                device.sendRPC('MbRtuClient.WriteHoldingRegisters', {
                    id: v.id,
                    sid: v.sid,
                    addr: v.addr,
                    values: v.values
                })
        );
    }

    @Component.Expose('WriteSingleRegister', {
        params: MbrtuclientWriteSingleParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async writeSingleRegister(v: MbrtuclientWriteSingleParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc(
            'MbRtuClient.WriteSingleRegister',
            () =>
                device.sendRPC('MbRtuClient.WriteSingleRegister', {
                    id: v.id,
                    sid: v.sid,
                    addr: v.addr,
                    value: v.value
                })
        );
    }

    @Component.Expose('WriteCoils', {
        params: MbrtuclientWriteCoilsParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async writeCoils(v: MbrtuclientWriteCoilsParamsSchemaDto) {
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return this.deviceRpc.wrapDeviceRpc('MbRtuClient.WriteCoils', () =>
            device.sendRPC('MbRtuClient.WriteCoils', {
                id: v.id,
                sid: v.sid,
                addr: v.addr,
                values: v.values
            })
        );
    }

    protected override getDefaultConfig() {
        return {};
    }
}
