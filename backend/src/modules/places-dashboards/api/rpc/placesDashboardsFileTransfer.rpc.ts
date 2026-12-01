import {
    FILE_TRANSFER_BEGIN_PARAMS_SCHEMA,
    FILE_TRANSFER_DESCRIBE,
    FILE_TRANSFER_UPLOAD_PARAMS_SCHEMA,
    FILE_TRANSFER_WRITE_CHUNK_PARAMS_SCHEMA,
    type FileTransferBeginParams,
    type FileTransferUploadParams,
    type FileTransferWriteChunkParams
} from '@contracts/fileTransfer';
import {FileTransferReadChunkParamsSchemaDto} from '@contracts/fileTransfer.params.dto';
import {
    NoRecord,
    RequirePermission,
    RpcController,
    RpcMethod
} from '@platform/rpc/utils/rpcCoreController.util';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';

import {
    FileTransfer,
    getFileTransfer,
    writeFileTransferChunk
} from '../../application/services/uploads/fileTransfer';
import {FileTransferReader} from '../../application/services/uploads/fileTransferReader';
import {FILE_TRANSFER_RPC} from '../dto/placesDashboardsRpc.dto';
import {PLACES_DASHBOARDS_PERMISSION} from '../permissions/placesDashboardsRpc.permission';

import type {Caller} from '@platform/rpc/Caller';
import type {DescribeOutput} from '@platform/rpc/types/describe';

/** fileTransfer.* RPC methods: check the call, hand the work to the file transfer services. */
@RpcController({
    name: FILE_TRANSFER_RPC.namespace,
    config: FILE_TRANSFER_RPC.config
})
export class PlacesDashboardsFileTransferRpc {
    public constructor(
        private readonly fileTransfer: FileTransfer,
        private readonly fileTransferReader: FileTransferReader
    ) {}

    @NoRecord()
    @RpcMethod(FILE_TRANSFER_RPC.method.Describe)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.open)
    public describe(): DescribeOutput {
        return FILE_TRANSFER_DESCRIBE;
    }

    @RpcMethod(FILE_TRANSFER_RPC.method.Begin)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.beginTransfer)
    public async begin(params: unknown, sender: Caller) {
        return this.fileTransfer.beginFileTransfer(
            validateOrThrow<FileTransferBeginParams>(
                params,
                FILE_TRANSFER_BEGIN_PARAMS_SCHEMA
            ),
            sender
        );
    }

    @RpcMethod(FILE_TRANSFER_RPC.method.WriteChunk)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.authenticatedWrite)
    public async writeChunk(params: unknown, sender: Caller) {
        return writeFileTransferChunk(
            validateOrThrow<FileTransferWriteChunkParams>(
                params,
                FILE_TRANSFER_WRITE_CHUNK_PARAMS_SCHEMA
            ),
            sender
        );
    }

    @NoRecord()
    @RpcMethod(FILE_TRANSFER_RPC.method.Get)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.authenticatedRead)
    public async get(params: unknown, sender: Caller) {
        return getFileTransfer(
            validateOrThrow<FileTransferUploadParams>(
                params,
                FILE_TRANSFER_UPLOAD_PARAMS_SCHEMA
            ),
            sender
        );
    }

    @RpcMethod(FILE_TRANSFER_RPC.method.Finalize)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.finalizeTransfer)
    public async finalize(params: unknown, sender: Caller) {
        return this.fileTransfer.finalizeFileTransfer(
            validateOrThrow<FileTransferUploadParams>(
                params,
                FILE_TRANSFER_UPLOAD_PARAMS_SCHEMA
            ),
            sender
        );
    }

    @RpcMethod(FILE_TRANSFER_RPC.method.Cancel)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.authenticatedWrite)
    public async cancel(params: unknown, sender: Caller) {
        return this.fileTransfer.cancelFileTransfer(
            validateOrThrow<FileTransferUploadParams>(
                params,
                FILE_TRANSFER_UPLOAD_PARAMS_SCHEMA
            ),
            sender
        );
    }

    @NoRecord()
    @RpcMethod(FILE_TRANSFER_RPC.method.ReadChunk, {
        params: FileTransferReadChunkParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readTransfer)
    public async readChunk(
        request: FileTransferReadChunkParamsSchemaDto,
        sender: Caller
    ) {
        return this.fileTransferReader.readChunk(request, sender);
    }
}
