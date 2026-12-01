import {PlacesDashboardsPvRefs} from '../../modules/places-dashboards/public/ports/placesDashboards.pvRefs.port';
import * as PvEnergy from '../../modules/reports/application/utils/report/pvEnergy';

import type {PvMeterRef} from '../../types/api/dashboard';

/** places-dashboards' PV-refs port over reports' PV energy rules. */
export class PlacesDashboardsPvRefsAdapter implements PlacesDashboardsPvRefs {
    public pvRefsOverlap(
        gridRefs: readonly PvMeterRef[],
        generationRefs: readonly PvMeterRef[]
    ): PvMeterRef | null {
        return PvEnergy.pvRefsOverlap(gridRefs, generationRefs);
    }

    public pvRefsSelfOverlap(refs: readonly PvMeterRef[]): PvMeterRef | null {
        return PvEnergy.pvRefsSelfOverlap(refs);
    }
}
