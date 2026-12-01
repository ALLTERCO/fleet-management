// Every method forwards to the internal function; nothing is kept or run at construction
import {Injectable} from '@nestjs/common';

import {
    assetRoot,
    resolveAssetDiskPath
} from '../../application/services/asset/placesDashboardsAssetPaths.service';
import {floorPlanUploadRoot} from '../../application/services/placesDashboardsFloorPlanPaths.service';

/** Where visual assets and floor plans live on disk. */
@Injectable()
export class PlacesDashboardsPathsFacade {
    /** Disk path of the visual assets directory. */
    public assetRoot(
        ...args: Parameters<typeof assetRoot>
    ): ReturnType<typeof assetRoot> {
        return assetRoot(...args);
    }

    /** Disk path of a stored visual asset; null when the path is not an asset path. */
    public resolveAssetDiskPath(
        ...args: Parameters<typeof resolveAssetDiskPath>
    ): ReturnType<typeof resolveAssetDiskPath> {
        return resolveAssetDiskPath(...args);
    }

    /** Disk path of the directory served at /uploads/floor-plans. */
    public floorPlanUploadRoot(
        ...args: Parameters<typeof floorPlanUploadRoot>
    ): ReturnType<typeof floorPlanUploadRoot> {
        return floorPlanUploadRoot(...args);
    }
}
