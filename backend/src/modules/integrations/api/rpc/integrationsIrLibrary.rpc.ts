// irlibrary.*: org-level IR code library: CRUD, IRDB CSV / Flipper .ir import, push to a device.
import {IRLIBRARY_DESCRIBE} from '@contracts/irlibrary';
import {
    IrlibraryCatalogListParamsDto,
    IrlibraryImportCatalogParamsDto,
    IrlibraryImportFileParamsDto,
    IrlibraryListParamsDto,
    IrlibraryPushToDeviceParamsDto,
    IrlibrarySaveParamsDto
} from '@contracts/irlibrary.params.dto';
import {
    NoRecord,
    RequirePermission,
    RpcController,
    RpcMethod
} from '@platform/rpc/utils/rpcCoreController.util';

import {IntegrationsIrLibraryService} from '../../application/services/irLibrary/integrationsIrLibrary.service';
import {IRLIBRARY_RPC} from '../dto/integrationsRpc.dto';
import {INTEGRATIONS_PERMISSION} from '../permissions/integrationsRpc.permission';

import type {Caller} from '@platform/rpc/Caller';
import type {DescribeOutput} from '@platform/rpc/types/describe';

/** irlibrary.* RPC methods: check the call, hand the work to the IR library service. */
@RpcController({
    name: IRLIBRARY_RPC.namespace,
    viewerVisible: IRLIBRARY_RPC.viewerVisible
})
export class IntegrationsIrLibraryRpc {
    public constructor(
        private readonly irLibrary: IntegrationsIrLibraryService
    ) {}

    @NoRecord()
    @RpcMethod(IRLIBRARY_RPC.method.Describe)
    @RequirePermission(INTEGRATIONS_PERMISSION.open)
    public describe(): DescribeOutput {
        return IRLIBRARY_DESCRIBE;
    }

    @NoRecord()
    @RpcMethod(IRLIBRARY_RPC.method.List, {params: IrlibraryListParamsDto})
    @RequirePermission(INTEGRATIONS_PERMISSION.readConfigurations)
    public list(p: IrlibraryListParamsDto, sender: Caller) {
        return this.irLibrary.list(p, sender);
    }

    @RpcMethod(IRLIBRARY_RPC.method.Save, {params: IrlibrarySaveParamsDto})
    @RequirePermission(INTEGRATIONS_PERMISSION.createConfigurations)
    public save(p: IrlibrarySaveParamsDto, sender: Caller) {
        return this.irLibrary.save(p, sender);
    }

    @RpcMethod(IRLIBRARY_RPC.method.Update)
    @RequirePermission(INTEGRATIONS_PERMISSION.updateConfigurationsComponent)
    public update(params: unknown, sender: Caller) {
        return this.irLibrary.update(params, sender);
    }

    @RpcMethod(IRLIBRARY_RPC.method.Delete)
    @RequirePermission(INTEGRATIONS_PERMISSION.deleteConfigurationsComponent)
    public delete(params: unknown, sender: Caller) {
        return this.irLibrary.delete(params, sender);
    }

    @RpcMethod(IRLIBRARY_RPC.method.ImportFile, {
        params: IrlibraryImportFileParamsDto
    })
    @RequirePermission(INTEGRATIONS_PERMISSION.createConfigurations)
    public importFile(p: IrlibraryImportFileParamsDto, sender: Caller) {
        return this.irLibrary.importFile(p, sender);
    }

    @NoRecord()
    @RpcMethod(IRLIBRARY_RPC.method.CatalogList, {
        params: IrlibraryCatalogListParamsDto
    })
    @RequirePermission(INTEGRATIONS_PERMISSION.readConfigurations)
    public catalogList(p: IrlibraryCatalogListParamsDto) {
        return this.irLibrary.catalogList(p);
    }

    @RpcMethod(IRLIBRARY_RPC.method.ImportCatalog, {
        params: IrlibraryImportCatalogParamsDto
    })
    @RequirePermission(INTEGRATIONS_PERMISSION.createConfigurations)
    public importCatalog(p: IrlibraryImportCatalogParamsDto, sender: Caller) {
        return this.irLibrary.importCatalog(p, sender);
    }

    @RpcMethod(IRLIBRARY_RPC.method.PushToDevice, {
        params: IrlibraryPushToDeviceParamsDto
    })
    @RequirePermission(INTEGRATIONS_PERMISSION.executeDevice)
    public pushToDevice(p: IrlibraryPushToDeviceParamsDto, sender: Caller) {
        return this.irLibrary.pushToDevice(p, sender);
    }
}
