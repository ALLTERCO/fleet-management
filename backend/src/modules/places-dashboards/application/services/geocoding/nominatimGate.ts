// Shared bucket across all instances + callers. One key per cluster.

import {tuning} from '@platform/config/tuning';
import {incrementLabeledCounter} from '@platform/observability/Observability';
import {rateLimiter} from '@platform/redis/services/redisServices.service';

import {NOMINATIM_BUCKET_KEY} from '../../utils/placesDashboardsNominatimGate.util';

export async function tryAcquireNominatimSlot(): Promise<boolean> {
    const ok = await rateLimiter.consume(
        NOMINATIM_BUCKET_KEY,
        tuning.geocoding.nominatimRpsCap,
        tuning.geocoding.nominatimRpsCap
    );
    if (!ok) {
        incrementLabeledCounter('geo_nominatim_calls_total', {
            outcome: 'rate_limited'
        });
    }
    return ok;
}
