import fs from 'node:fs/promises';

import {Injectable} from '@nestjs/common';
import {envInt} from '@platform/config/envReader.js';
import {tuning} from '@platform/config/tuning.js';
import RpcError from '@platform/rpc/types/RpcError.js';
import {DomainError} from '@platform/shared/errors/domainError';

import {getAssetById} from '../../../adapters/repositories/asset/assetRepository.js';
import {
    ASSET_TRANSFER_DEFAULT_CHUNK_BYTES,
    ASSET_TRANSFER_MAX_CHUNK_BYTES,
    ASSET_TRANSFER_MAX_UPLOAD_BYTES,
    assertIntegerInRange,
    assetUnavailable,
    decodeCanonicalAssetBase64,
    invalidParams,
    MIN_UPLOAD_BYTES,
    responseSafeChunkBytes
} from '../../utils/placesDashboardsAssetTransfer.util';
import {AssetUpload} from './assetUpload.js';
import {resolveAssetDiskPath} from './placesDashboardsAssetPaths.service.js';

import type {VisualAssetDto} from '@contracts/asset.js';
import type {
    AssetTransferDeps,
    DiskChunk,
    UploadAssetBase64Input
} from '../../types/placesDashboardsAssetTransfer.types';

interface ReadAssetChunkInput {
    organizationId: string;
    assetId: string;
    offset?: number;
    maxBytes?: number;
}

interface AssetChunkResult {
    id: string;
    contentType: string;
    sha256: string;
    totalSizeBytes: number;
    offset: number;
    nextOffset: number;
    eof: boolean;
    data: string;
}

export function createAssetTransfer(deps: AssetTransferDeps) {
    async function uploadBase64(
        input: UploadAssetBase64Input
    ): Promise<VisualAssetDto> {
        const bytes = decodeCanonicalAssetBase64(
            input.data,
            deps.maxUploadBytes()
        );
        return deps.upload({...input, bytes});
    }

    async function readChunk(
        input: ReadAssetChunkInput
    ): Promise<AssetChunkResult> {
        const offset = input.offset ?? 0;
        const requestedBytes =
            input.maxBytes ?? ASSET_TRANSFER_DEFAULT_CHUNK_BYTES;
        assertIntegerInRange(offset, 'offset', 0, Number.MAX_SAFE_INTEGER);
        assertIntegerInRange(
            requestedBytes,
            'maxBytes',
            1,
            ASSET_TRANSFER_MAX_CHUNK_BYTES
        );
        const asset = await deps.getAsset(input.organizationId, input.assetId);
        if (!asset) throw DomainError.notFound('visual_asset', input.assetId);
        const diskPath = deps.resolveDiskPath(asset.file_path);
        if (!diskPath) return assetUnavailable();

        const maxBytes = Math.min(
            requestedBytes,
            responseSafeChunkBytes(deps.maxResponseBytes())
        );
        let chunk: DiskChunk;
        try {
            chunk = await deps.readDiskChunk(diskPath, offset, maxBytes);
        } catch (error) {
            if (error instanceof RpcError || error instanceof DomainError)
                throw error;
            return assetUnavailable();
        }
        if (chunk.sizeBytes !== asset.size_bytes) return assetUnavailable();
        const nextOffset = offset + chunk.bytes.byteLength;
        return {
            id: asset.id,
            contentType: asset.content_type,
            sha256: asset.sha256,
            totalSizeBytes: asset.size_bytes,
            offset,
            nextOffset,
            eof: nextOffset >= asset.size_bytes,
            data: chunk.bytes.toString('base64')
        };
    }

    return {uploadBase64, readChunk};
}

/** What AssetTransfer offers its takers. */
interface AssetTransferContract
    extends Pick<AssetTransfer, 'uploadAssetBase64' | 'readAssetChunk'> {}

/** The asset upload and chunked read over the real upload, repository and disk. */
@Injectable()
export class AssetTransfer implements AssetTransferContract {
    private readonly transfer: ReturnType<typeof createAssetTransfer>;

    constructor(assetUpload: AssetUpload) {
        this.transfer = createAssetTransfer({
            upload: ({data: _data, ...input}) => assetUpload.uploadAsset(input),
            getAsset: getAssetById,
            resolveDiskPath: resolveAssetDiskPath,
            readDiskChunk: AssetTransfer.readFileChunk,
            maxUploadBytes: () =>
                Math.min(
                    ASSET_TRANSFER_MAX_UPLOAD_BYTES,
                    envInt(
                        'FM_VIRTUAL_IMAGE_MAX_BYTES',
                        ASSET_TRANSFER_MAX_UPLOAD_BYTES,
                        MIN_UPLOAD_BYTES
                    )
                ),
            maxResponseBytes: () => tuning.mcp.readMaxBytes
        });
    }

    uploadAssetBase64(
        ...args: Parameters<
            ReturnType<typeof createAssetTransfer>['uploadBase64']
        >
    ) {
        return this.transfer.uploadBase64(...args);
    }

    readAssetChunk(
        ...args: Parameters<ReturnType<typeof createAssetTransfer>['readChunk']>
    ) {
        return this.transfer.readChunk(...args);
    }

    private static async readFileChunk(
        filePath: string,
        offset: number,
        maxBytes: number
    ): Promise<DiskChunk> {
        const file = await fs.open(filePath, 'r');
        try {
            const stat = await file.stat();
            if (!stat.isFile()) throw new Error('asset path is not a file');
            if (offset > stat.size) {
                invalidParams(`offset exceeds asset size ${stat.size}`);
            }
            const length = Math.min(maxBytes, stat.size - offset);
            if (length === 0)
                return {bytes: Buffer.alloc(0), sizeBytes: stat.size};
            const buffer = Buffer.allocUnsafe(length);
            const {bytesRead} = await file.read(buffer, 0, length, offset);
            return {bytes: buffer.subarray(0, bytesRead), sizeBytes: stat.size};
        } finally {
            await file.close();
        }
    }
}
