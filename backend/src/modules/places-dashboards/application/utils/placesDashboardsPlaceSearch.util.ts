import {LOCAL_CONFIDENCE_MIN} from './placesDashboardsGeocoding.util';

import type {GeocodeCandidate} from '@contracts/location';

export function localHitIsStrong(local: GeocodeCandidate[]): boolean {
    return local.length > 0 && local[0].score >= LOCAL_CONFIDENCE_MIN;
}
