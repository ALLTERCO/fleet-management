import {tuning} from '../../config/tuning';
import {getLevel} from '../level';
import {HISTOGRAM_DEFS} from '../metricNames';
import {histogram} from './metrics';

const def = HISTOGRAM_DEFS.redis_write_pending_at_admit_commands;

// Buckets at 1/8, 1/4, 3/8, 1/2, 3/4 and all of FM_REDIS_WRITE_MAX_PENDING_COMMANDS,
// so both lane limits (half for stream lanes, all for the others) are edges.
const pendingAtAdmit = histogram({
    name: def.prometheusName,
    help: def.help,
    labelNames: ['lane'] as const,
    buckets: [
        ...new Set(
            [1 / 8, 1 / 4, 3 / 8, 1 / 2, 3 / 4, 1].map((share) =>
                Math.ceil(share * tuning.redis.writeMaxPendingCommands)
            )
        )
    ]
});

export function recordRedisWritePendingAtAdmit(
    lane: string,
    inFlight: number
): void {
    if (getLevel() < 2) return;
    pendingAtAdmit.observe({lane}, inFlight);
}
