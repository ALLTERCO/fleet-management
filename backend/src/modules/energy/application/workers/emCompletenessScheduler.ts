// Periodic EM completeness check, leader-gated so one process sweeps the fleet.

import {Injectable} from '@nestjs/common';
import {envInt} from '@platform/config/envReader';
import {tuning} from '@platform/config/tuning';
import {callMethod} from '@platform/database/PostgresProvider';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {LeaderGate} from '@platform/redis/services/redisLeaderGate.service';
import {getLogger} from '@platform/shared/services/logging/logger';

import {EmCompletenessService} from '../services/emCompletenessService';
import {type CallDb} from '../types/energyEmCompleteness.types';
import {METRIC} from '../types/energyMetrics.types';
import {COVERAGE_BOOTSTRAP_DELAY_MS} from '../utils/energyEmCompletenessScheduler.util';

import type {EmCompletenessSettings} from '../types/energyEmCompletenessService.types';

const LEADER_NAME = 'em-completeness-scheduler';

/** The EM completeness scheduler's lifecycle, as the app boot and tests drive it. */
interface EmCompletenessSchedulerLifecycle {
    start(): void;
    stop(): void;
    isRunning(): boolean;
}

/** EM completeness sweep on an interval; the app boot starts and stops it. */
@Injectable()
export class EmCompletenessScheduler
    implements EmCompletenessSchedulerLifecycle
{
    private static readonly INTERVAL_MS = envInt(
        'FM_EM_COMPLETENESS_INTERVAL_MS',
        60 * 60 * 1000
    );

    private static readonly SETTINGS: EmCompletenessSettings = {
        // Holes younger than this are left to the gap fill.
        settleMs: envInt('FM_EM_COMPLETENESS_SETTLE_MS', 30 * 60 * 1000),
        maxSpanMs: envInt(
            'FM_EM_COMPLETENESS_MAX_SPAN_MS',
            24 * 60 * 60 * 1000
        ),
        counterLookbackMs: envInt(
            'FM_EM_COUNTER_CHECK_LOOKBACK_MS',
            24 * 60 * 60 * 1000
        ),
        // One tolerance for the completeness check and the bill's counter check.
        counterTolerancePct: tuning.energy.emCounterCheckTolerancePct
    };

    private readonly logger = getLogger('EmCompletenessScheduler');
    private timer: NodeJS.Timeout | null = null;
    private bootstrapTimer: NodeJS.Timeout | null = null;
    private running = false;
    private registered = false;
    // A sweep longer than the interval makes the next tick skip, never run beside it.
    private busy = false;

    constructor(
        private readonly completeness: EmCompletenessService,
        private readonly leaderGate: LeaderGate,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    /** One leader-gated sweep; the interval timer and tests call it. */
    public async runSweep(deps?: {callDb?: CallDb}): Promise<void> {
        if (!this.leaderGate.isLeader(LEADER_NAME)) return;
        if (this.busy) {
            this.logger.warn(
                'em completeness sweep skipped: the previous sweep is still running'
            );
            return;
        }
        this.busy = true;
        const callDb = deps?.callDb ?? callMethod;
        try {
            await this.runCoverageBootstrap(callDb);
            const result = await this.completeness.sweepEmCompleteness({
                callDb,
                nowMs: Date.now(),
                settings: EmCompletenessScheduler.SETTINGS
            });
            if (result.findings > 0 || result.failures > 0) {
                this.logger.warn(
                    'em completeness: %d channel(s), %d new incomplete range(s), %d failure(s)',
                    result.channelsChecked,
                    result.findings,
                    result.failures
                );
            }
        } catch (err) {
            this.observabilityRecorder.incrementCounter(
                METRIC.emCompletenessSweepErrors
            );
            this.logger.error('em completeness sweep failed', {err});
        } finally {
            this.busy = false;
        }
    }

    public start(): void {
        this.registerStats();
        if (this.running) {
            this.logger.warn('EM completeness scheduler already running');
            return;
        }
        this.running = true;
        void this.leaderGate.startLeaderGate(LEADER_NAME);
        this.timer = setInterval(() => {
            void this.runSweep();
        }, EmCompletenessScheduler.INTERVAL_MS);
        this.timer.unref?.();
        this.bootstrapTimer = setTimeout(() => {
            if (this.leaderGate.isLeader(LEADER_NAME)) {
                void this.runCoverageBootstrap(callMethod);
            }
        }, COVERAGE_BOOTSTRAP_DELAY_MS);
        this.bootstrapTimer.unref?.();
        this.logger.info(
            'EM completeness scheduler started (interval=%dms)',
            EmCompletenessScheduler.INTERVAL_MS
        );
    }

    public stop(): void {
        this.running = false;
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
        if (this.bootstrapTimer) {
            clearTimeout(this.bootstrapTimer);
            this.bootstrapTimer = null;
        }
        this.logger.info('EM completeness scheduler stopped');
    }

    public isRunning(): boolean {
        return this.running;
    }

    // A failure leaves the rest to writers and the next sweep.
    private async runCoverageBootstrap(callDb: CallDb): Promise<void> {
        try {
            const built = await this.completeness.bootstrapEmCoverage(callDb);
            if (built > 0) {
                this.logger.info(
                    'em record coverage built for %d channel(s)',
                    built
                );
            }
        } catch (err) {
            this.observabilityRecorder.incrementCounter(
                METRIC.emCompletenessSweepErrors
            );
            this.logger.error('em record coverage bootstrap failed', {err});
        }
    }

    private registerStats(): void {
        if (this.registered) return;
        this.registered = true;
        this.observabilityRecorder.registerModule('emCompletenessScheduler', {
            stats: () => ({running: this.running ? 1 : 0}),
            topology: {
                role: 'service',
                cluster: 'services',
                zone: 'operations',
                upstreams: ['dbPool'],
                label: 'EM Completeness Check',
                description:
                    'Minute-record and lifetime-counter completeness of EM history',
                route: '/monitoring/services'
            }
        });
    }
}
