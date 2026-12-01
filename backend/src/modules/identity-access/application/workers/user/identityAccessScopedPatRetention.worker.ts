// Env-driven periodic sweep of stale FM-issued scoped PAT rows — started by
// the app boot at boot. Runs only on the leader; .unref() so the interval never
// keeps the event loop alive.
import {Injectable} from '@nestjs/common';

import {envIntRequired} from '../../../../../platform/config/envReader';
import {LeaderGate} from '../../../../../platform/redis/services/redisLeaderGate.service';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {sweepStaleScopedPats} from '../../services/user/tokenStore';

const SWEEP_LEADER_NAME = 'scoped-pat-sweep';

/** Background work with a start and a stop, as the app boot drives it. */
export interface ScopedPatRetentionSweepBackgroundWork {
    start(): void;
    stop(): void;
}

@Injectable()
export class ScopedPatRetentionSweep
    implements ScopedPatRetentionSweepBackgroundWork
{
    private readonly logger = getLogger('scoped-pat');
    private timer: NodeJS.Timeout | null = null;

    public constructor(private readonly leaderGate: LeaderGate) {}

    public start(): void {
        if (this.timer) return;
        const intervalMs = envIntRequired('FM_SCOPED_PAT_SWEEP_INTERVAL_MS');
        const retentionDays = envIntRequired('FM_SCOPED_PAT_RETENTION_DAYS');
        void this.leaderGate.startLeaderGate(SWEEP_LEADER_NAME);
        this.timer = setInterval(() => {
            if (!this.leaderGate.isLeader(SWEEP_LEADER_NAME)) return;
            sweepStaleScopedPats(retentionDays)
                .then((n) => {
                    if (n > 0)
                        this.logger.info('swept %d stale scoped PAT row(s)', n);
                })
                .catch((err) =>
                    this.logger.warn('scoped PAT retention sweep failed', {err})
                );
        }, intervalMs);
        this.timer.unref?.();
    }

    public stop(): void {
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
    }
}
