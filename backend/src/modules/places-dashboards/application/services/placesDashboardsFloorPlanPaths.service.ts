// Where uploaded floor plans live on disk.

import path from 'node:path';

export const FLOOR_PLAN_UPLOAD_ROOT = path.resolve(
    __dirname,
    '../../../../../uploads/floor-plans'
);

/** Disk path of the directory served at /uploads/floor-plans. */
export function floorPlanUploadRoot(): string {
    return FLOOR_PLAN_UPLOAD_ROOT;
}
