import {TARIFF_DESCRIBE} from '@contracts/tariff';
import {identityAccess} from '@modules/identity-access/public/facade/identityAccess.facade';
import {
    NoRecord,
    RequirePermission,
    RpcController,
    RpcMethod
} from '@platform/rpc/utils/rpcCoreController.util';

import {LiveTariffRepository} from '../../adapters/repositories/liveTariffRepository';
import {TariffRepository} from '../../adapters/repositories/tariffRepository';
import {
    handleTariffAdd,
    handleTariffAssign,
    handleTariffBillingPeriodAt,
    handleTariffBillingPeriods,
    handleTariffDelete,
    handleTariffGet,
    handleTariffList,
    handleTariffListAssignments,
    handleTariffResolveAssignments,
    handleTariffResolvePricing,
    handleTariffSetLiveSource,
    handleTariffUpdate,
    handleTariffWriteComponents
} from '../../application/services/tariff/tariffHandlers';
import {namesExistingTariff} from '../../application/utils/energyTariff.util';
import {TARIFF_RPC} from '../dto/energyRpc.dto';
import {ENERGY_PERMISSION} from '../permissions/energyRpc.permission';

import type {Caller} from '@platform/rpc/Caller';
import type {DescribeOutput} from '@platform/rpc/types/describe';

/** tariff.* RPC methods: check the call, hand the work to the tariff handlers. */
@RpcController({name: TARIFF_RPC.namespace})
export class EnergyTariffRpc {
    public constructor(
        private readonly tariffRepository: TariffRepository,
        private readonly liveTariffRepository: LiveTariffRepository
    ) {}

    @NoRecord()
    @RpcMethod(TARIFF_RPC.method.Describe)
    @RequirePermission(ENERGY_PERMISSION.open)
    public describe(): DescribeOutput {
        return TARIFF_DESCRIBE;
    }

    @RpcMethod(TARIFF_RPC.method.List)
    @RequirePermission(ENERGY_PERMISSION.readReports)
    public async list(params: unknown, sender: Caller) {
        return handleTariffList(params, sender, this.tariffRepository);
    }

    @RpcMethod(TARIFF_RPC.method.Get)
    @RequirePermission(ENERGY_PERMISSION.readReportsComponent)
    public async get(params: unknown, sender: Caller) {
        await identityAccess.requireTenantWideComponentPermission(
            sender,
            'reports',
            'read'
        );
        return handleTariffGet(params, sender, this.tariffRepository);
    }

    @RpcMethod(TARIFF_RPC.method.BillingPeriods)
    @RequirePermission(ENERGY_PERMISSION.readReports)
    public async billingPeriods(params: unknown, sender: Caller) {
        return handleTariffBillingPeriods(
            params,
            sender,
            this.tariffRepository
        );
    }

    @RpcMethod(TARIFF_RPC.method.BillingPeriodAt)
    @RequirePermission(ENERGY_PERMISSION.readReports)
    public async billingPeriodAt(params: unknown, sender: Caller) {
        return handleTariffBillingPeriodAt(
            params,
            sender,
            this.tariffRepository
        );
    }

    @RpcMethod(TARIFF_RPC.method.ListAssignments)
    @RequirePermission(ENERGY_PERMISSION.readReports)
    public async listAssignments(params: unknown, sender: Caller) {
        return handleTariffListAssignments(
            params,
            sender,
            this.tariffRepository
        );
    }

    @RpcMethod(TARIFF_RPC.method.ResolveAssignments)
    @RequirePermission(ENERGY_PERMISSION.readReports)
    public async resolveAssignments(params: unknown, sender: Caller) {
        return handleTariffResolveAssignments(
            params,
            sender,
            this.tariffRepository
        );
    }

    @RpcMethod(TARIFF_RPC.method.ResolvePricing)
    @RequirePermission(ENERGY_PERMISSION.readReports)
    public async resolvePricing(params: unknown, sender: Caller) {
        return handleTariffResolvePricing(
            params,
            sender,
            this.tariffRepository
        );
    }

    @RpcMethod(TARIFF_RPC.method.Add)
    @RequirePermission(ENERGY_PERMISSION.createReportsComponent)
    public async add(params: unknown, sender: Caller) {
        if (namesExistingTariff(params)) {
            await identityAccess.requireTenantWideComponentPermission(
                sender,
                'reports',
                'update'
            );
        }
        return handleTariffAdd(params, sender, this.tariffRepository);
    }

    @RpcMethod(TARIFF_RPC.method.Update)
    @RequirePermission(ENERGY_PERMISSION.updateReportsComponent)
    public async update(params: unknown, sender: Caller) {
        await identityAccess.requireTenantWideComponentPermission(
            sender,
            'reports',
            'update'
        );
        return handleTariffUpdate(params, sender, this.tariffRepository);
    }

    @RpcMethod(TARIFF_RPC.method.Delete)
    @RequirePermission(ENERGY_PERMISSION.deleteReportsComponent)
    public async delete(params: unknown, sender: Caller) {
        await identityAccess.requireTenantWideComponentPermission(
            sender,
            'reports',
            'delete'
        );
        return handleTariffDelete(params, sender, this.tariffRepository);
    }

    @RpcMethod(TARIFF_RPC.method.Assign)
    @RequirePermission(ENERGY_PERMISSION.updateReports)
    public async assign(params: unknown, sender: Caller) {
        return handleTariffAssign(params, sender, this.tariffRepository);
    }

    @RpcMethod(TARIFF_RPC.method.SetLiveSource)
    @RequirePermission(ENERGY_PERMISSION.updateReports)
    public async setLiveSource(params: unknown, sender: Caller) {
        return handleTariffSetLiveSource(
            params,
            sender,
            this.tariffRepository,
            this.liveTariffRepository
        );
    }

    @RpcMethod(TARIFF_RPC.method.WriteComponents)
    @RequirePermission(ENERGY_PERMISSION.updateReports)
    public async writeComponents(params: unknown, sender: Caller) {
        return handleTariffWriteComponents(
            params,
            sender,
            this.tariffRepository
        );
    }
}
