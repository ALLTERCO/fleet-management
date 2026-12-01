import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {getLogger} from '@platform/shared/services/logging/logger';
import {
    type LeaderPollHandle,
    LeaderPollWorker
} from '@platform/shared/workers/leaderPollWorker';

import {runRetentionCleanup} from '../../../adapters/repositories/deviceIngress/deviceIngressRepository';
import {CONN_METRIC} from '../../types/deviceConnectionMetrics.types';

const LEADER_NAME = 'device-ingress-cleanup';

/** The device ingress retention cleanup, as the app boot starts and stops it. */
interface DeviceIngressCleanupBackgroundWork {
    start(): Promise<void>;
    stop(): void;
    runCleanup(): Promise<void>;
}

/** Leader-only poll worker that runs the device ingress retention cleanup on the tuned interval. */
@Injectable()
export class DeviceIngressCleanup
    implements DeviceIngressCleanupBackgroundWork
{
    private readonly logger = getLogger('device-ingress-cleanup');

    private readonly worker: LeaderPollHandle;

    public constructor(
        private readonly leaderPollWorker: LeaderPollWorker,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {
        this.worker = this.leaderPollWorker.createLeaderPollWorker({
            leaderName: LEADER_NAME,
            logger: this.logger,
            pollIntervalMs: () => tuning.deviceIngress.cleanupIntervalMs,
            tick: () => this.runCleanup()
        });
    }

    public async start(): Promise<void> {
        await this.worker.start();
    }

    public stop(): void {
        this.worker.stop();
    }

    public async runCleanup(): Promise<void> {
        const result = await runRetentionCleanup({
            waitingRoomRetentionDays:
                tuning.deviceIngress.waitingRoomRetentionDays,
            connectionHistoryRetentionDays:
                tuning.deviceIngress.connectionHistoryRetentionDays,
            setupSessionRetentionDays:
                tuning.deviceIngress.setupSessionRetentionDays,
            pendingDisconnectRetentionHours:
                tuning.deviceIngress.pendingDisconnectRetentionHours
        });
        this.observabilityRecorder.incrementCounter(
            CONN_METRIC.deviceIngressCleanupRowsTotal,
            result.expiredCredentials +
                result.expiredSetupSessions +
                result.expiredWaitingRoomEntries +
                result.disconnectedConnections +
                result.deletedSetupSessions +
                result.appliedPendingDisconnects +
                result.deletedPendingDisconnects
        );
    }
}
