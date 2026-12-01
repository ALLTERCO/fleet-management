// Filesystem layout for the asset library: one file per (org, sha256).

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import {Injectable} from '@nestjs/common';
import {SvgSanitizeHost} from '@platform/shared/svgSanitizeHost';
import {SVG_MAX_BYTES} from '@platform/shared/utils/svgLimits';
import sharp from 'sharp';

import {ASSET_URL_PREFIX} from '../../utils/placesDashboardsAssetPaths.util';
import {assetRoot} from './placesDashboardsAssetPaths.service';

import type {SaveAssetResult} from '../../types/placesDashboardsAssetStorage.types';

const MIME_EXT: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/webp': 'webp',
    'image/svg+xml': 'svg'
};

const MAX_RASTER_DIM = 512;
const LIBRARY_SUBDIR = 'library';

interface SaveAssetInput {
    organizationId: string;
    contentType: string;
    bytes: Buffer;
}

/** What AssetStorage offers its takers. */
interface AssetStorageContract
    extends Pick<AssetStorage, 'saveAssetToLibrary'> {}

/** Writes library assets to disk: one sanitized or resized file per (org, sha256). */
@Injectable()
export class AssetStorage implements AssetStorageContract {
    static readonly ALLOWED_MIME: ReadonlySet<string> = new Set([
        'image/png',
        'image/jpeg',
        'image/jpg',
        'image/webp',
        'image/svg+xml'
    ]);

    public constructor(private readonly svgSanitizeHost: SvgSanitizeHost) {}

    private static safeSegment(s: string): string {
        return s.replace(/[^a-zA-Z0-9._-]/g, '_');
    }

    private async processBytes(
        contentType: string,
        bytes: Buffer
    ): Promise<{finalBytes: Buffer; ext: string}> {
        const ext = MIME_EXT[contentType];
        if (!ext) throw new Error(`unsupported content type: ${contentType}`);
        const isSvg = contentType === 'image/svg+xml';
        const finalBytes = isSvg
            ? await this.svgSanitizeHost.sanitizeSvgInWorker(
                  bytes,
                  SVG_MAX_BYTES.visualAsset
              )
            : await sharp(bytes)
                  .rotate()
                  .resize({
                      width: MAX_RASTER_DIM,
                      height: MAX_RASTER_DIM,
                      fit: 'inside',
                      withoutEnlargement: true
                  })
                  .toBuffer();
        return {finalBytes, ext};
    }

    async saveAssetToLibrary(input: SaveAssetInput): Promise<SaveAssetResult> {
        const {finalBytes, ext} = await this.processBytes(
            input.contentType,
            input.bytes
        );
        const sha256 = crypto
            .createHash('sha256')
            .update(finalBytes)
            .digest('hex');
        const filename = `${sha256}.${ext}`;
        const orgSeg = AssetStorage.safeSegment(input.organizationId);
        const dir = path.join(assetRoot(), orgSeg, LIBRARY_SUBDIR);
        await fs.mkdir(dir, {recursive: true});
        await fs.writeFile(path.join(dir, filename), finalBytes);
        return {
            filePath: `${ASSET_URL_PREFIX}/${orgSeg}/${LIBRARY_SUBDIR}/${filename}`,
            sha256,
            sizeBytes: finalBytes.byteLength,
            contentType: input.contentType
        };
    }
}
