// Upload orchestrator: write file to disk, register or dedup the row.

import {Injectable} from '@nestjs/common';
import RpcError from '@platform/rpc/types/RpcError';

import {
    createOrFindAsset,
    rowToDto
} from '../../../adapters/repositories/asset/assetRepository';
import {AssetStorage} from './assetStorage';

import type {VisualAssetDto} from '../../types/placesDashboardsAssetRepository.types';
import type {SaveAssetResult} from '../../types/placesDashboardsAssetStorage.types';

interface UploadAssetInput {
    organizationId: string;
    uploadedBy: string;
    contentType: string;
    bytes: Buffer;
    label?: string | null;
    context?: string;
}

/** What AssetUpload offers its takers. */
interface AssetUploadContract extends Pick<AssetUpload, 'uploadAsset'> {}

/** Stores an uploaded asset on disk and registers or dedups its row. */
@Injectable()
export class AssetUpload implements AssetUploadContract {
    constructor(private readonly assetStorage: AssetStorage) {}

    async uploadAsset(input: UploadAssetInput): Promise<VisualAssetDto> {
        if (!AssetStorage.ALLOWED_MIME.has(input.contentType)) {
            throw RpcError.InvalidParams(
                `unsupported content type "${input.contentType}"`
            );
        }
        const saved: SaveAssetResult =
            await this.assetStorage.saveAssetToLibrary({
                organizationId: input.organizationId,
                contentType: input.contentType,
                bytes: input.bytes
            });
        const row = await createOrFindAsset({
            organizationId: input.organizationId,
            filePath: saved.filePath,
            sha256: saved.sha256,
            contentType: saved.contentType,
            sizeBytes: saved.sizeBytes,
            label: input.label ?? null,
            uploadedBy: input.uploadedBy,
            context: input.context
        });
        return rowToDto(row);
    }
}
