// Leader-elected sweep (logging.fn_sweep_audit): device-referenced rows honor
// their group's retention, device-less rows fall to a global fallback. The
// blanket Timescale policy is only a safety ceiling.

import {IdentityAccessFacade} from '@modules/identity-access/public/facade/identityAccess.facade';
import {Inject, Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {callMethod, extractScalar} from '@platform/database/PostgresProvider';
import {
    incrementCounter,
    registerModule
} from '@platform/observability/Observability';
import {LeaderGate} from '@platform/redis/services/redisLeaderGate.service';

import {AUDIT_RETENTION_LOGGER} from '../types/audit.tokens';
import {AUDIT_METRIC} from '../types/auditMetrics.types';

import type {Logger} from '@platform/shared/types/logging/logger.interfaces';
import type {AuditRetentionSweep} from '../types/audit.interfaces';

const LEADER_NAME = 'audit-retention-scheduler';

// Group-policy defaults passed as fn_sweep_audit fallbacks; the SQL resolves
// per-row days from group metadata first and uses these only when none apply.
function sweepParams(
    identityAccess: IdentityAccessFacade
): Record<string, number | null> {
    const p = identityAccess.groupPolicy();
    return {
        p_fallback_days: p.auditRetentionFallbackDays,
        p_default_standard: p.auditRetentionDaysByType.standard,
        p_default_operational: p.auditRetentionDaysByType.operational,
        p_default_critical: p.auditRetentionDaysByType.critical,
        p_default_custom: p.auditRetentionDaysByType.custom
    };
}

/** Audit retention sweep on an interval; Nest starts it at boot complete. */
@Injectable()
export class AuditRetentionScheduler implements AuditRetentionSweep {
    private timer: NodeJS.Timeout | null = null;
    private running = false;
    private registered = false;

    public constructor(
        private readonly identityAccess: IdentityAccessFacade,
        @Inject(AUDIT_RETENTION_LOGGER) private readonly logger: Logger,
        private readonly leaderGate: LeaderGate
    ) {}

    public start(): void {
        this.registerStats();
        if (this.running) {
            this.logger.warn('Audit retention scheduler already running');
            return;
        }
        this.running = true;
        void this.leaderGate.startLeaderGate(LEADER_NAME);
        this.timer = setInterval(() => {
            void this.sweepIfLeader();
        }, tuning.auditRetention.sweepIntervalMs);
        this.timer.unref?.();
        this.logger.info(
            'Audit retention scheduler started (interval=%dms)',
            tuning.auditRetention.sweepIntervalMs
        );
    }

    public stop(): void {
        this.running = false;
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
        this.logger.info('Audit retention scheduler stopped');
    }

    public isRunning(): boolean {
        return this.running;
    }

    /** One leader-gated tick, as the interval runs it. */
    public sweepOnce(): Promise<void> {
        return this.sweepIfLeader();
    }

    // Leader-only — without this every pod would run the fleet-wide DELETE.
    private async sweepIfLeader(): Promise<void> {
        if (!this.leaderGate.isLeader(LEADER_NAME)) {
            this.logger.debug('skipping audit retention sweep — not leader');
            return;
        }
        try {
            await this.sweep();
        } catch (err) {
            incrementCounter(AUDIT_METRIC.retentionSweepErrors);
            this.logger.error('audit retention sweep failed', {err});
        }
    }

    private async sweep(): Promise<void> {
        const result = await callMethod(
            'logging.fn_sweep_audit',
            sweepParams(this.identityAccess)
        );
        const deleted = Number(extractScalar(result?.rows)) || 0;
        incrementCounter(AUDIT_METRIC.retentionSwept, deleted);
        this.logger.info('audit retention sweep deleted %d row(s)', deleted);
    }

    private registerStats(): void {
        if (this.registered) return;
        this.registered = true;
        registerModule('auditRetentionScheduler', {
            stats: () => ({
                running: this.running ? 1 : 0
            }),
            topology: {
                role: 'service',
                cluster: 'services',
                zone: 'operations',
                upstreams: ['dbPool'],
                label: 'Audit Retention Scheduler',
                description: 'Per-device audit retention sweep',
                route: '/monitoring/services'
            }
        });
    }
}
