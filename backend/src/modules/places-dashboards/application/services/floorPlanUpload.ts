// Probe dimensions, strip EXIF, hash, save under uploads/floor-plans/<locationId>/<hash>

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import {Injectable} from '@nestjs/common';
import {SvgSanitizeHost} from '@platform/shared/svgSanitizeHost';
import {SVG_MAX_BYTES} from '@platform/shared/utils/svgLimits';
import sharp from 'sharp';

import {FLOOR_PLAN_URL_PREFIX} from '../utils/placesDashboardsFloorPlanPaths.util';
import {PDF_CONTENT_TYPE} from '../utils/placesDashboardsFloorPlanPdf.util';
import {convertPdfToSvg} from './floorPlanPdf';
import {FLOOR_PLAN_UPLOAD_ROOT} from './placesDashboardsFloorPlanPaths.service';

// PDF is converted before writing, so it is stored as .svg like any vector plan
const MIME_EXT: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/webp': 'webp',
    'image/svg+xml': 'svg',
    [PDF_CONTENT_TYPE]: 'svg'
};

interface SavedFloorPlan {
    url: string;
    widthPx: number;
    heightPx: number;
    sha256: string;
    sizeBytes: number;
    /** MIME of the stored asset, which differs from the upload for PDF (stored as SVG) */
    contentType: string;
}

/** What FloorPlanUpload offers its takers. */
interface FloorPlanUploadContract
    extends Pick<FloorPlanUpload, 'saveFloorPlan'> {}

/** Probes, sanitizes and stores uploaded floor plans. */
@Injectable()
export class FloorPlanUpload implements FloorPlanUploadContract {
    static readonly ALLOWED_MIME: ReadonlySet<string> = new Set([
        'image/png',
        'image/jpeg',
        'image/jpg',
        'image/webp',
        'image/svg+xml',
        PDF_CONTENT_TYPE
    ]);

    public constructor(private readonly svgSanitizeHost: SvgSanitizeHost) {}

    async saveFloorPlan(opts: {
        locationId: number;
        contentType: string;
        bytes: Buffer;
    }): Promise<SavedFloorPlan> {
        const {locationId, contentType, bytes} = opts;
        const ext = MIME_EXT[contentType];
        if (!ext) {
            throw new Error(`unsupported content type: ${contentType}`);
        }

        // Raster is probed and EXIF-stripped; SVG skips sharp re-encode, which would lose vectors
        let finalBytes: Buffer;
        let widthPx: number;
        let heightPx: number;

        // Converter output is untrusted: PDF becomes SVG, then gets the same sanitize and probe
        const svgBytes =
            contentType === PDF_CONTENT_TYPE
                ? await convertPdfToSvg(bytes)
                : contentType === 'image/svg+xml'
                  ? bytes
                  : null;

        if (svgBytes) {
            // Strip XSS payloads before write.
            const clean = await this.svgSanitizeHost.sanitizeSvgInWorker(
                svgBytes,
                SVG_MAX_BYTES.floorPlan
            );
            const meta = await sharp(clean).metadata();
            widthPx = meta.width ?? 0;
            heightPx = meta.height ?? 0;
            finalBytes = clean;
        } else {
            const img = sharp(bytes);
            const meta = await img.metadata();
            widthPx = meta.width ?? 0;
            heightPx = meta.height ?? 0;
            // toBuffer() without withMetadata() drops EXIF/ICC/XMP.
            finalBytes = await img.toBuffer();
        }

        if (widthPx < 1 || heightPx < 1) {
            throw new Error('image has zero or unknown dimensions');
        }

        const sha256 = crypto
            .createHash('sha256')
            .update(finalBytes)
            .digest('hex');
        const filename = `${sha256}.${ext}`;
        const dir = path.join(FLOOR_PLAN_UPLOAD_ROOT, String(locationId));
        await fs.mkdir(dir, {recursive: true});
        const fullPath = path.join(dir, filename);
        await fs.writeFile(fullPath, finalBytes);

        return {
            url: `${FLOOR_PLAN_URL_PREFIX}/${locationId}/${filename}`,
            widthPx,
            heightPx,
            sha256,
            sizeBytes: finalBytes.byteLength,
            contentType: svgBytes ? 'image/svg+xml' : contentType
        };
    }
}
