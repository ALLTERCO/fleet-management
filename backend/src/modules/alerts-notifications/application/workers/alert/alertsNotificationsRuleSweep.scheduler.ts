// Periodic alert rule sweep, started by the app boot and stopped on graceful
// shutdown. Runs on one leader; .unref() so the interval never keeps the
// event loop alive on exit.
import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../../platform/config/tuning';
import {LeaderGate} from '../../../../../platform/redis/services/redisLeaderGate.service';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {
    RULE_SWEEP_LEADER_NAME,
    RuleSweepService
} from '../../services/alert/RuleSweep';

import type {SweepTick} from '../../services/alert/sweepPacer';

/** Background work with a start, a stop and a running flag, as the app boot drives it. */
export interface RuleSweepSchedulerBackgroundWork {
    start(): void;
    stop(): void;
    isRunning(): boolean;
}

@Injectable()
export class RuleSweepScheduler implements RuleSweepSchedulerBackgroundWork {
    private readonly logger = getLogger('RuleSweep');
    private timer: NodeJS.Timeout | null = null;
    private started = false;
    private tickInProgress = false;
    private runningTick: SweepTick | null = null;
    // Work units the last scheduled tick admitted; the next one paces to it.
    private lastTickUnits = 0;

    public constructor(
        private readonly ruleSweep: RuleSweepService,
        private readonly leaderGate: LeaderGate
    ) {}

    public start(): void {
        if (this.started) return;
        this.started = true;
        this.lastTickUnits = 0;
        void this.leaderGate.startLeaderGate(RULE_SWEEP_LEADER_NAME);
        this.timer = setInterval(
            () => void this.onInterval(),
            tuning.alert.sweepIntervalSec * 1000
        );
        this.timer.unref?.();
        this.logger.info(
            'alert sweep started (interval=%ds, spread=%dms)',
            tuning.alert.sweepIntervalSec,
            this.ruleSweep.sweepSpreadMs()
        );
        void this.onInterval();
    }

    public stop(): void {
        if (!this.started) return;
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
        this.runningTick?.stop();
        this.started = false;
        this.ruleSweep.resetOrgRotation();
        this.logger.info('alert sweep stopped');
    }

    public isRunning(): boolean {
        return this.started;
    }

    private async onInterval(): Promise<void> {
        if (
            !this.ruleSweep.shouldRunTick({
                leader: this.leaderGate.isLeader(RULE_SWEEP_LEADER_NAME),
                enabled: tuning.alert.sweepEnabled,
                inProgress: this.tickInProgress
            })
        ) {
            return;
        }
        this.tickInProgress = true;
        try {
            await this.runScheduledTick();
        } catch (err) {
            this.logger.error('alert sweep tick failed', {err});
        } finally {
            this.tickInProgress = false;
        }
    }

    // Spreads the scheduled tick over its window at the size of the last tick.
    private async runScheduledTick(): Promise<void> {
        const startedAt = Date.now();
        const tick = this.ruleSweep.scheduledSweepTick(
            startedAt,
            this.lastTickUnits
        );
        this.runningTick = tick;
        try {
            await this.ruleSweep.runSweepTick(startedAt, tick);
            if (!tick.pacer.stopped)
                this.lastTickUnits = tick.pacer.admittedUnits;
        } finally {
            this.runningTick = null;
        }
    }
}
