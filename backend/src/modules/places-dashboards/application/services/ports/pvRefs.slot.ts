// The slot behind places-dashboards' PV-refs port; app wiring fills it before boot.

import {NOT_WIRED} from '../../utils/placesDashboardsPvRefsSlot.util';

import type {PvMeterRef} from '@contracts/dashboard';
import type {PlacesDashboardsPvRefs} from '../../../public/ports/placesDashboards.pvRefs.port';

// One slot, filled by app wiring before boot.
const slot: {pvRefs?: PlacesDashboardsPvRefs} = {};

export function setPlacesDashboardsPvRefs(
    pvRefs: PlacesDashboardsPvRefs | undefined
): void {
    slot.pvRefs = pvRefs;
}

/** First generation ref that overlaps a grid ref, else null; throws while unset. */
export function pvRefsOverlap(
    gridRefs: readonly PvMeterRef[],
    generationRefs: readonly PvMeterRef[]
): PvMeterRef | null {
    if (!slot.pvRefs) {
        throw new Error(NOT_WIRED);
    }
    return slot.pvRefs.pvRefsOverlap(gridRefs, generationRefs);
}

/** First ref that overlaps an earlier ref in the same array, else null; throws while unset. */
export function pvRefsSelfOverlap(
    refs: readonly PvMeterRef[]
): PvMeterRef | null {
    if (!slot.pvRefs) {
        throw new Error(NOT_WIRED);
    }
    return slot.pvRefs.pvRefsSelfOverlap(refs);
}
