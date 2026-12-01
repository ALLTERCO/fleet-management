// Periodic system health sweep, started by the app boot and stopped on graceful
// shutdown. Runs on one leader; .unref() so the interval never keeps the
// event loop alive on exit.
import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../../platform/config';
import {LeaderGate} from '../../../../../platform/redis/services/redisLeaderGate.service';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {
    SYSTEM_HEALTH_SWEEP_LEADER_NAME,
    SystemHealthSweepService
} from '../../services/alert/systemHealthSweep';

/** Background work with a start and a stop, as the app boot drives it. */
export interface SystemHealthSweepBackgroundWork {
    start(): void;
    stop(): void;
}

@Injectable()
export class SystemHealthSweepWorker
    implements SystemHealthSweepBackgroundWork
{
    private readonly logger = getLogger('system-health');
    private timer: NodeJS.Timeout | undefined;
    private sweepInFlight = false;

    public constructor(
        private readonly sweep: SystemHealthSweepService,
        private readonly leaderGate: LeaderGate
    ) {}

    public start(): void {
        const intervalMs = tuning.alert.systemHealthSweepMs;
        if (this.timer || intervalMs <= 0) return;
        if (tuning.redis.disabled)
            this.logger.warn(
                'System health retry state is process-local because Redis is disabled; pending alerts cannot survive a backend restart'
            );
        void this.leaderGate.startLeaderGate(SYSTEM_HEALTH_SWEEP_LEADER_NAME);
        this.timer = setInterval(() => {
            void this.tick();
        }, intervalMs);
        this.timer.unref?.();
    }

    public stop(): void {
        if (this.timer) clearInterval(this.timer);
        this.timer = undefined;
    }

    private async tick(): Promise<void> {
        if (
            this.sweepInFlight ||
            !this.leaderGate.isLeader(SYSTEM_HEALTH_SWEEP_LEADER_NAME)
        )
            return;
        this.sweepInFlight = true;
        try {
            await this.sweep.runSystemHealthSweep();
        } catch (err) {
            this.logger.error('system health sweep failed', {err});
        } finally {
            this.sweepInFlight = false;
        }
    }
}
