// Disk roots for the asset library.

import path from 'node:path';

const VISUAL_ASSET_ROOT = path.resolve(
    __dirname,
    '../../../../../uploads/visual-assets'
);

export function visualAssetUploadRoot(): string {
    return VISUAL_ASSET_ROOT;
}
