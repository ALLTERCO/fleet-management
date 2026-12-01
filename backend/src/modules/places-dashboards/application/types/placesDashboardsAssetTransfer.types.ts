import type {VisualAssetDto} from '@contracts/asset.js';
import type {VisualAssetRow} from './placesDashboardsAssetRepository.types.js';

export interface UploadAssetBase64Input {
    organizationId: string;
    uploadedBy: string;
    contentType: string;
    data: string;
    label?: string | null;
    context?: string;
}

export interface DiskChunk {
    bytes: Buffer;
    sizeBytes: number;
}

export interface AssetTransferDeps {
    upload(
        input: UploadAssetBase64Input & {bytes: Buffer}
    ): Promise<VisualAssetDto>;
    getAsset(
        organizationId: string,
        assetId: string
    ): Promise<VisualAssetRow | null>;
    resolveDiskPath(filePath: string): string | null;
    readDiskChunk(
        filePath: string,
        offset: number,
        maxBytes: number
    ): Promise<DiskChunk>;
    maxUploadBytes(): number;
    maxResponseBytes(): number;
}
