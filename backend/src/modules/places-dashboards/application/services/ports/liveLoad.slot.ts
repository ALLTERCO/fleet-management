import {NOT_WIRED} from '../../utils/placesDashboardsLiveLoadSlot.util';

import type {PlacesDashboardsLiveLoad} from '../../../public/ports/placesDashboards.liveLoad.port';
import type {PlacesDashboardsLiveDevice} from '../../../public/types/placesDashboards.liveLoad.types';

const slot: {liveLoad?: PlacesDashboardsLiveLoad} = {};

export function setPlacesDashboardsLiveLoad(
    liveLoad: PlacesDashboardsLiveLoad | undefined
): void {
    slot.liveLoad = liveLoad;
}

export function sumLiveLoad(
    devices: readonly PlacesDashboardsLiveDevice[]
): number {
    if (!slot.liveLoad) {
        throw new Error(NOT_WIRED);
    }
    return slot.liveLoad.sumLiveLoad(devices);
}
