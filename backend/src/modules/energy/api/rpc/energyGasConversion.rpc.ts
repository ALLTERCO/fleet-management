import {GAS_CONVERSION_DESCRIBE} from '@contracts/gasConversion';
import {
    GasCvSchemaDto,
    GasProfileSchemaDto,
    GasZoneSchemaDto
} from '@contracts/gasConversion.params.dto';
import {
    NoRecord,
    RequirePermission,
    RpcController,
    RpcMethod
} from '@platform/rpc/utils/rpcCoreController.util';

import {EnergyGasConversionAdminService} from '../../application/services/gasConversion/energyGasConversionAdmin.service';
import {GAS_CONVERSION_RPC} from '../dto/energyRpc.dto';
import {ENERGY_PERMISSION} from '../permissions/energyRpc.permission';

import type {Caller} from '@platform/rpc/Caller';
import type {DescribeOutput} from '@platform/rpc/types/describe';

/** gasConversion.* RPC methods: check the call, hand the work to the gas conversion service. */
@RpcController({name: GAS_CONVERSION_RPC.namespace})
export class EnergyGasConversionRpc {
    public constructor(
        private readonly admin: EnergyGasConversionAdminService
    ) {}

    @NoRecord()
    @RpcMethod(GAS_CONVERSION_RPC.method.Describe)
    @RequirePermission(ENERGY_PERMISSION.open)
    public describe(): DescribeOutput {
        return GAS_CONVERSION_DESCRIBE;
    }

    @RpcMethod(GAS_CONVERSION_RPC.method.UpsertZone, {params: GasZoneSchemaDto})
    @RequirePermission(ENERGY_PERMISSION.updateReports)
    public async upsertZone(payload: GasZoneSchemaDto, sender: Caller) {
        return this.admin.upsertZone(payload, sender);
    }

    @RpcMethod(GAS_CONVERSION_RPC.method.UpsertProfile, {
        params: GasProfileSchemaDto
    })
    @RequirePermission(ENERGY_PERMISSION.updateReports)
    public async upsertProfile(payload: GasProfileSchemaDto, sender: Caller) {
        return this.admin.upsertProfile(payload, sender);
    }

    @RpcMethod(GAS_CONVERSION_RPC.method.AddCalorificValue, {
        params: GasCvSchemaDto
    })
    @RequirePermission(ENERGY_PERMISSION.updateReports)
    public async addCalorificValue(payload: GasCvSchemaDto, sender: Caller) {
        return this.admin.addCalorificValue(payload, sender);
    }

    @RpcMethod(GAS_CONVERSION_RPC.method.ListZones)
    @RequirePermission(ENERGY_PERMISSION.readReports)
    public async listZones(params: unknown, sender: Caller) {
        return this.admin.listZones(params, sender);
    }

    @RpcMethod(GAS_CONVERSION_RPC.method.ListProfiles)
    @RequirePermission(ENERGY_PERMISSION.readReports)
    public async listProfiles(params: unknown, sender: Caller) {
        return this.admin.listProfiles(params, sender);
    }

    @RpcMethod(GAS_CONVERSION_RPC.method.ListCalorificValues)
    @RequirePermission(ENERGY_PERMISSION.readReports)
    public async listCalorificValues(params: unknown, sender: Caller) {
        return this.admin.listCalorificValues(params, sender);
    }
}
