// Disk locations of the asset library: pure path rules, no state.

import fs from 'node:fs/promises';
import path from 'node:path';

import {visualAssetUploadRoot} from '../../../../virtual-devices/application/services/virtualImageUpload';
import {ASSET_URL_PREFIX} from '../../utils/placesDashboardsAssetPaths.util';

/** Disk root of every organization's asset files. */
export function assetRoot(): string {
    return visualAssetUploadRoot();
}

// Asset files live under /uploads/visual-assets/{org}/library/ only.
export function resolveAssetDiskPath(filePath: string): string | null {
    const prefix = `${ASSET_URL_PREFIX}/`;
    if (!filePath.startsWith(prefix)) return null;
    const relative = filePath.slice(prefix.length);
    const absolute = path.resolve(visualAssetUploadRoot(), relative);
    const root = path.resolve(visualAssetUploadRoot());
    if (absolute === root || !absolute.startsWith(`${root}${path.sep}`)) {
        return null;
    }
    return absolute;
}

export async function deleteAssetFromDisk(filePath: string): Promise<void> {
    const disk = resolveAssetDiskPath(filePath);
    if (!disk) return;
    await fs.unlink(disk).catch(() => {
        // Already gone — treat as success since the SoT is the DB row.
    });
}
