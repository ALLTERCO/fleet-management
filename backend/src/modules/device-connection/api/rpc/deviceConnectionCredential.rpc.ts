import {CREDENTIAL_DESCRIBE} from '@contracts/credential';
import {
    CredentialClearParamsSchemaDto,
    CredentialConfirmOldParamsSchemaDto,
    CredentialGetManyParamsSchemaDto,
    CredentialGetParamsSchemaDto,
    CredentialListFailedParamsSchemaDto,
    CredentialListPushesParamsSchemaDto,
    CredentialPushStatusParamsSchemaDto,
    CredentialRetryParamsSchemaDto,
    CredentialRevealParamsSchemaDto,
    CredentialRotateParamsSchemaDto,
    CredentialSetParamsSchemaDto
} from '@contracts/credential.params.dto';
import {
    NoRecord,
    RequirePermission,
    RpcController,
    RpcMethod
} from '@platform/rpc/utils/rpcCoreController.util';

import {DeviceConnectionCredentialService} from '../../application/services/credential/deviceConnectionCredential.service';
import {CREDENTIAL_RPC} from '../dto/deviceConnectionRpc.dto';
import {DEVICE_CONNECTION_PERMISSION} from '../permissions/deviceConnectionRpc.permission';

import type {Caller} from '@platform/rpc/Caller';
import type {DescribeOutput} from '@platform/rpc/types/describe';

/** credential.* RPC methods: check the call, hand the work to the credential service. */
@RpcController({name: CREDENTIAL_RPC.namespace, config: CREDENTIAL_RPC.config})
export class DeviceConnectionCredentialRpc {
    public constructor(
        private readonly service: DeviceConnectionCredentialService
    ) {}

    @NoRecord()
    @RpcMethod(CREDENTIAL_RPC.method.Describe)
    @RequirePermission(DEVICE_CONNECTION_PERMISSION.open)
    public describe(): DescribeOutput {
        return CREDENTIAL_DESCRIBE;
    }

    @NoRecord()
    @RpcMethod(CREDENTIAL_RPC.method.List)
    @RequirePermission(DEVICE_CONNECTION_PERMISSION.viewAuthz)
    public list(params: unknown, sender: Caller) {
        return this.service.list(params, sender);
    }

    @NoRecord()
    @RpcMethod(CREDENTIAL_RPC.method.Get, {
        params: CredentialGetParamsSchemaDto
    })
    @RequirePermission(DEVICE_CONNECTION_PERMISSION.viewAuthz)
    public get(p: CredentialGetParamsSchemaDto, sender: Caller) {
        return this.service.get(p, sender);
    }

    @NoRecord()
    @RpcMethod(CREDENTIAL_RPC.method.GetMany, {
        params: CredentialGetManyParamsSchemaDto
    })
    @RequirePermission(DEVICE_CONNECTION_PERMISSION.viewAuthz)
    public getMany(p: CredentialGetManyParamsSchemaDto, sender: Caller) {
        return this.service.getMany(p, sender);
    }

    @RpcMethod(CREDENTIAL_RPC.method.Reveal, {
        params: CredentialRevealParamsSchemaDto
    })
    @RequirePermission(DEVICE_CONNECTION_PERMISSION.manageAuthz)
    public reveal(p: CredentialRevealParamsSchemaDto, sender: Caller) {
        return this.service.reveal(p, sender);
    }

    @RpcMethod(CREDENTIAL_RPC.method.Set, {
        params: CredentialSetParamsSchemaDto
    })
    @RequirePermission(DEVICE_CONNECTION_PERMISSION.manageAuthz)
    public set(p: CredentialSetParamsSchemaDto, sender: Caller) {
        return this.service.set(p, sender);
    }

    @RpcMethod(CREDENTIAL_RPC.method.Rotate, {
        params: CredentialRotateParamsSchemaDto
    })
    @RequirePermission(DEVICE_CONNECTION_PERMISSION.manageAuthz)
    public rotate(p: CredentialRotateParamsSchemaDto, sender: Caller) {
        return this.service.rotate(p, sender);
    }

    @RpcMethod(CREDENTIAL_RPC.method.Clear, {
        params: CredentialClearParamsSchemaDto
    })
    @RequirePermission(DEVICE_CONNECTION_PERMISSION.manageAuthz)
    public clear(p: CredentialClearParamsSchemaDto, sender: Caller) {
        return this.service.clear(p, sender);
    }

    @RpcMethod(CREDENTIAL_RPC.method.Retry, {
        params: CredentialRetryParamsSchemaDto
    })
    @RequirePermission(DEVICE_CONNECTION_PERMISSION.manageAuthz)
    public retry(p: CredentialRetryParamsSchemaDto, sender: Caller) {
        return this.service.retry(p, sender);
    }

    @RpcMethod(CREDENTIAL_RPC.method.ConfirmOld, {
        params: CredentialConfirmOldParamsSchemaDto
    })
    @RequirePermission(DEVICE_CONNECTION_PERMISSION.manageAuthz)
    public confirmOld(p: CredentialConfirmOldParamsSchemaDto, sender: Caller) {
        return this.service.confirmOld(p, sender);
    }

    @NoRecord()
    @RpcMethod(CREDENTIAL_RPC.method.ListFailed, {
        params: CredentialListFailedParamsSchemaDto
    })
    @RequirePermission(DEVICE_CONNECTION_PERMISSION.viewAuthz)
    public listFailed(p: CredentialListFailedParamsSchemaDto, sender: Caller) {
        return this.service.listFailed(p, sender);
    }

    @NoRecord()
    @RpcMethod(CREDENTIAL_RPC.method.PushStatus, {
        params: CredentialPushStatusParamsSchemaDto
    })
    @RequirePermission(DEVICE_CONNECTION_PERMISSION.viewAuthz)
    public pushStatus(p: CredentialPushStatusParamsSchemaDto, sender: Caller) {
        return this.service.pushStatus(p, sender);
    }

    @NoRecord()
    @RpcMethod(CREDENTIAL_RPC.method.ListPushes, {
        params: CredentialListPushesParamsSchemaDto
    })
    @RequirePermission(DEVICE_CONNECTION_PERMISSION.viewAuthz)
    public listPushes(p: CredentialListPushesParamsSchemaDto, sender: Caller) {
        return this.service.listPushes(p, sender);
    }
}
