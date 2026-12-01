import {Inject, Injectable} from '@nestjs/common';
import {
    incrementCounter,
    registerModule
} from '@platform/observability/Observability';
import {LeaderGate} from '@platform/redis/services/redisLeaderGate.service';

import {FirmwareSchedulerStoreService} from '../services/firmwareSchedulerStore.service';
import {type FirmwareBackgroundWork} from '../types/firmware.interfaces';
import {
    FIRMWARE_AUTO_UPDATE_RUNNER,
    FIRMWARE_SCHEDULER_LOGGER
} from '../types/firmware.tokens';
import {FIRMWARE_METRIC} from '../types/firmwareMetrics.types';
import {msUntilNextSunday3AM} from '../utils/firmwareSchedule.utils';

import type {Logger} from '@platform/shared/types/logging/logger.interfaces';
import type {FirmwareAutoUpdateRunSummary} from '../types/firmwareAutoUpdate.types';

const LEADER_NAME = 'firmware-scheduler';

/** Firmware auto-update scheduler: runs every Sunday at 03:00 UTC. */
@Injectable()
export class FirmwareScheduler implements FirmwareBackgroundWork {
    private timeout: NodeJS.Timeout | null = null;
    private running = false;
    private registered = false;
    private nextTargetMs = 0;

    public constructor(
        @Inject(FIRMWARE_AUTO_UPDATE_RUNNER)
        private readonly runAutoUpdate: () => Promise<FirmwareAutoUpdateRunSummary>,
        private readonly store: FirmwareSchedulerStoreService,
        @Inject(FIRMWARE_SCHEDULER_LOGGER) private readonly logger: Logger,
        private readonly leaderGate: LeaderGate
    ) {}

    public start(): void {
        this.registerStats();
        if (this.running) {
            this.logger.warn('Scheduler already running');
            return;
        }
        this.running = true;
        void this.leaderGate.startLeaderGate(LEADER_NAME);
        void this.scheduleNextRun('Firmware auto-update scheduler started.');
    }

    private registerStats(): void {
        if (this.registered) return;
        this.registered = true;
        registerModule('firmwareScheduler', {
            stats: () => ({
                running: this.running ? 1 : 0
            }),
            topology: {
                role: 'service',
                cluster: 'services',
                zone: 'operations',
                upstreams: ['registry'],
                label: 'Firmware Scheduler',
                description: 'Auto-update scheduler',
                route: '/monitoring/services'
            }
        });
    }

    public stop(): void {
        this.running = false;
        if (this.timeout) {
            clearTimeout(this.timeout);
            this.timeout = null;
        }
        this.logger.info('Firmware auto-update scheduler stopped');
    }

    public isRunning(): boolean {
        return this.running;
    }

    // Returns true when this pod actually ran the fan-out (won the slot claim).
    public async fireForSlot(slotMs: number): Promise<boolean> {
        // Leader only — fast pre-filter so followers don't all race the claim.
        if (!this.leaderGate.isLeader(LEADER_NAME)) {
            this.logger.info('Skipping firmware auto-update — not leader');
            return false;
        }
        if (!(await this.store.claimFireSlot(slotMs))) {
            this.logger.info(
                'Skipping firmware auto-update — slot %d already claimed',
                slotMs
            );
            return false;
        }
        this.logger.info('Running scheduled firmware auto-update check...');

        try {
            const result = await this.runAutoUpdate();
            this.logger.info(
                'Scheduled auto-update completed: checked=%d, queued=%d, failed=%d',
                result.checked,
                result.queued,
                result.failed
            );
        } catch (error: unknown) {
            this.logger.error(
                'Scheduled auto-update failed:',
                (error as {message?: unknown} | null | undefined)?.message ||
                    error
            );
        }
        return true;
    }

    // Advance the target by 7d and skip missed slots if a run overran.
    private advanceTarget(): void {
        const weekMs = 7 * 24 * 60 * 60 * 1000;
        const now = Date.now();
        let missed = 0;
        while (this.nextTargetMs <= now) {
            this.nextTargetMs += weekMs;
            missed++;
        }
        if (missed > 1) {
            incrementCounter(FIRMWARE_METRIC.schedulerMissedRuns, missed - 1);
            this.logger.warn(
                'firmware scheduler skipped %d missed weekly slot(s)',
                missed - 1
            );
        }
    }

    private async scheduleNextRun(logPrefix: string): Promise<void> {
        if (!this.running) {
            return;
        }
        if (this.timeout) {
            clearTimeout(this.timeout);
            this.timeout = null;
        }
        // Reconcile with the persisted target first: a follower or a new leader would otherwise drift ahead of Redis and skip a week; max() keeps the latest.
        const persisted = await this.store.loadNextTarget();
        if (persisted > this.nextTargetMs) this.nextTargetMs = persisted;
        if (this.nextTargetMs <= 0) {
            this.nextTargetMs = Date.now() + msUntilNextSunday3AM(new Date());
        } else {
            this.advanceTarget();
        }
        // Only the leader writes the shared target; followers keep their armed timer so failover is fast.
        if (this.leaderGate.isLeader(LEADER_NAME)) {
            await this.store.saveNextTarget(this.nextTargetMs);
        }
        const msUntilNextRun = Math.max(0, this.nextTargetMs - Date.now());
        // Capture the armed slot so every leader firing for it derives the same claim key.
        const armedSlotMs = this.nextTargetMs;
        this.logger.info(
            '%s Next run: %s',
            logPrefix,
            new Date(this.nextTargetMs).toISOString()
        );
        this.timeout = setTimeout(async () => {
            this.timeout = null;
            if (!this.running) return;
            try {
                await this.fireForSlot(armedSlotMs);
            } catch (err) {
                this.logger.error('%s run failed: %s', logPrefix, err);
            } finally {
                await this.scheduleNextRun(
                    'Firmware auto-update scheduler run completed.'
                ).catch((err) =>
                    this.logger.error(
                        '%s reschedule failed: %s',
                        logPrefix,
                        err
                    )
                );
            }
        }, msUntilNextRun);
        this.timeout.unref?.();
    }
}
