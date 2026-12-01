import {MOBILE_DESCRIBE} from '@contracts/mobile';
import {MobileSyncDeltaParamsSchemaDto} from '@contracts/mobile.params.dto';
import {
    NoRecord,
    RequirePermission,
    RpcController,
    RpcMethod
} from '@platform/rpc/utils/rpcCoreController.util';

import {IntegrationsMobileSyncService} from '../../application/services/mobile/integrationsMobileSync.service';
import {MOBILE_RPC} from '../dto/integrationsRpc.dto';
import {INTEGRATIONS_PERMISSION} from '../permissions/integrationsRpc.permission';

import type {Caller} from '@platform/rpc/Caller';

/** mobile.* RPC methods: check the call, hand the work to the mobile sync service. */
@RpcController({
    name: MOBILE_RPC.namespace,
    viewerVisible: MOBILE_RPC.viewerVisible,
    config: MOBILE_RPC.config
})
export class IntegrationsMobileRpc {
    public constructor(
        private readonly mobileSync: IntegrationsMobileSyncService
    ) {}

    @NoRecord()
    @RpcMethod(MOBILE_RPC.method.Describe)
    @RequirePermission(INTEGRATIONS_PERMISSION.open)
    public describe() {
        return MOBILE_DESCRIBE;
    }

    @NoRecord()
    @RpcMethod(MOBILE_RPC.method.GetBootstrap)
    @RequirePermission(INTEGRATIONS_PERMISSION.authenticatedUser)
    public getBootstrap(params: unknown, sender: Caller) {
        return this.mobileSync.getBootstrap(params, sender);
    }

    @NoRecord()
    @RpcMethod(MOBILE_RPC.method.SyncDelta, {
        params: MobileSyncDeltaParamsSchemaDto
    })
    @RequirePermission(INTEGRATIONS_PERMISSION.authenticatedUser)
    public syncDelta(p: MobileSyncDeltaParamsSchemaDto, sender: Caller) {
        return this.mobileSync.syncDelta(p, sender);
    }
}
