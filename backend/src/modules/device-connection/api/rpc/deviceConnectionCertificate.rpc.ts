import {CERTIFICATE_DESCRIBE} from '@contracts/certificate';
import {
    CertificateDeleteParamsSchemaDto,
    CertificateExportParamsSchemaDto,
    CertificateGetIssueDefaultsParamsSchemaDto,
    CertificateGetParamsSchemaDto,
    CertificateImportParamsSchemaDto,
    CertificateIssueDeviceParamsSchemaDto,
    CertificateListParamsSchemaDto,
    CertificateListPushesParamsSchemaDto,
    CertificatePreflightPushParamsSchemaDto,
    CertificatePushStatusParamsSchemaDto,
    CertificatePushToDevicesParamsSchemaDto,
    CertificateSetGroupsParamsSchemaDto,
    CertificateSetTagsParamsSchemaDto,
    CertificateSignCsrParamsSchemaDto,
    CertificateUpdateParamsSchemaDto
} from '@contracts/certificate.params.dto';
import {
    NoRecord,
    RequirePermission,
    RpcController,
    RpcMethod
} from '@platform/rpc/utils/rpcCoreController.util';

import {DeviceConnectionCertificateService} from '../../application/services/certificate/deviceConnectionCertificate.service';
import {CERTIFICATE_RPC} from '../dto/deviceConnectionRpc.dto';
import {DEVICE_CONNECTION_PERMISSION} from '../permissions/deviceConnectionRpc.permission';

import type {Caller} from '@platform/rpc/Caller';
import type {DescribeOutput} from '@platform/rpc/types/describe';

/** certificate.* RPC methods: check the call, hand the work to the certificate service. */
@RpcController({
    name: CERTIFICATE_RPC.namespace,
    config: CERTIFICATE_RPC.config
})
export class DeviceConnectionCertificateRpc {
    public constructor(
        private readonly service: DeviceConnectionCertificateService
    ) {}

    @NoRecord()
    @RpcMethod(CERTIFICATE_RPC.method.Describe)
    @RequirePermission(DEVICE_CONNECTION_PERMISSION.open)
    public describe(): DescribeOutput {
        return CERTIFICATE_DESCRIBE;
    }

    @NoRecord()
    @RpcMethod(CERTIFICATE_RPC.method.List, {
        params: CertificateListParamsSchemaDto
    })
    @RequirePermission(DEVICE_CONNECTION_PERMISSION.viewAuthz)
    public list(p: CertificateListParamsSchemaDto, sender: Caller) {
        return this.service.list(p, sender);
    }

    @RpcMethod(CERTIFICATE_RPC.method.Get, {
        params: CertificateGetParamsSchemaDto
    })
    @RequirePermission(DEVICE_CONNECTION_PERMISSION.viewAuthz)
    public get(p: CertificateGetParamsSchemaDto, sender: Caller) {
        return this.service.get(p, sender);
    }

    @RpcMethod(CERTIFICATE_RPC.method.Import, {
        params: CertificateImportParamsSchemaDto
    })
    @RequirePermission(DEVICE_CONNECTION_PERMISSION.manageAuthz)
    public import(p: CertificateImportParamsSchemaDto, sender: Caller) {
        return this.service.import(p, sender);
    }

    @RpcMethod(CERTIFICATE_RPC.method.Update, {
        params: CertificateUpdateParamsSchemaDto
    })
    @RequirePermission(DEVICE_CONNECTION_PERMISSION.manageAuthz)
    public update(p: CertificateUpdateParamsSchemaDto, sender: Caller) {
        return this.service.update(p, sender);
    }

    @RpcMethod(CERTIFICATE_RPC.method.Delete, {
        params: CertificateDeleteParamsSchemaDto
    })
    @RequirePermission(DEVICE_CONNECTION_PERMISSION.manageAuthz)
    public delete(p: CertificateDeleteParamsSchemaDto, sender: Caller) {
        return this.service.delete(p, sender);
    }

    @RpcMethod(CERTIFICATE_RPC.method.SetTags, {
        params: CertificateSetTagsParamsSchemaDto
    })
    @RequirePermission(DEVICE_CONNECTION_PERMISSION.manageAuthz)
    public setTags(p: CertificateSetTagsParamsSchemaDto, sender: Caller) {
        return this.service.setTags(p, sender);
    }

    @RpcMethod(CERTIFICATE_RPC.method.SetGroups, {
        params: CertificateSetGroupsParamsSchemaDto
    })
    @RequirePermission(DEVICE_CONNECTION_PERMISSION.manageAuthz)
    public setGroups(p: CertificateSetGroupsParamsSchemaDto, sender: Caller) {
        return this.service.setGroups(p, sender);
    }

    @RpcMethod(CERTIFICATE_RPC.method.Export, {
        params: CertificateExportParamsSchemaDto
    })
    @RequirePermission(DEVICE_CONNECTION_PERMISSION.manageAuthz)
    public export(p: CertificateExportParamsSchemaDto, sender: Caller) {
        return this.service.export(p, sender);
    }

    @NoRecord()
    @RpcMethod(CERTIFICATE_RPC.method.GetIssueDefaults, {
        params: CertificateGetIssueDefaultsParamsSchemaDto
    })
    @RequirePermission(DEVICE_CONNECTION_PERMISSION.viewAuthz)
    public getIssueDefaults(p: CertificateGetIssueDefaultsParamsSchemaDto) {
        return this.service.getIssueDefaults(p);
    }

    @RpcMethod(CERTIFICATE_RPC.method.IssueDeviceCert, {
        params: CertificateIssueDeviceParamsSchemaDto
    })
    @RequirePermission(DEVICE_CONNECTION_PERMISSION.manageAuthz)
    public issueDeviceCert(
        p: CertificateIssueDeviceParamsSchemaDto,
        sender: Caller
    ) {
        return this.service.issueDeviceCert(p, sender);
    }

    @RpcMethod(CERTIFICATE_RPC.method.SignCsr, {
        params: CertificateSignCsrParamsSchemaDto
    })
    @RequirePermission(DEVICE_CONNECTION_PERMISSION.manageAuthz)
    public signCsr(p: CertificateSignCsrParamsSchemaDto, sender: Caller) {
        return this.service.signCsr(p, sender);
    }

    @NoRecord()
    @RpcMethod(CERTIFICATE_RPC.method.PreflightPush, {
        params: CertificatePreflightPushParamsSchemaDto
    })
    @RequirePermission(DEVICE_CONNECTION_PERMISSION.viewAuthz)
    public preflightPush(
        p: CertificatePreflightPushParamsSchemaDto,
        sender: Caller
    ) {
        return this.service.preflightPush(p, sender);
    }

    @RpcMethod(CERTIFICATE_RPC.method.PushToDevices, {
        params: CertificatePushToDevicesParamsSchemaDto
    })
    @RequirePermission(DEVICE_CONNECTION_PERMISSION.manageAuthz)
    public pushToDevices(
        p: CertificatePushToDevicesParamsSchemaDto,
        sender: Caller
    ) {
        return this.service.pushToDevices(p, sender);
    }

    @NoRecord()
    @RpcMethod(CERTIFICATE_RPC.method.PushStatus, {
        params: CertificatePushStatusParamsSchemaDto
    })
    @RequirePermission(DEVICE_CONNECTION_PERMISSION.viewAuthz)
    public pushStatus(p: CertificatePushStatusParamsSchemaDto, sender: Caller) {
        return this.service.pushStatus(p, sender);
    }

    @NoRecord()
    @RpcMethod(CERTIFICATE_RPC.method.ListPushes, {
        params: CertificateListPushesParamsSchemaDto
    })
    @RequirePermission(DEVICE_CONNECTION_PERMISSION.viewAuthz)
    public listPushes(p: CertificateListPushesParamsSchemaDto, sender: Caller) {
        return this.service.listPushes(p, sender);
    }
}
