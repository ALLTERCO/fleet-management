// Token rotation worker. Leader-gated, paced by rotationInFlight, restart-safe.

import {DevicesRegistryFacade} from '@modules/devices/public/facade/devices.registry.facade';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {getLogger} from '@platform/shared/services/logging/logger';
import {runBoundedParallel} from '@platform/shared/services/runBoundedParallel';
import {
    type LeaderPollHandle,
    LeaderPollWorker
} from '@platform/shared/workers/leaderPollWorker';

import {
    createCredential,
    finalizeCredentialRotation,
    getIdentity,
    updateCredentialState
} from '../../../adapters/repositories/deviceIngress/deviceIngressRepository';
import {
    claimQueuedJobs,
    countJobsInState,
    findOpenJobByCredential,
    markStaleSentWaiting,
    recordJobCredential,
    resumeRecordedJob,
    setJobState
} from '../../../adapters/repositories/deviceIngress/rotationJobRepository';
import {logDeviceIngressAudit} from '../../services/deviceIngress/audit';
import {requirePublicWsBaseUrl} from '../../services/deviceIngress/publicWsBaseUrl';
import {DeviceIngressRotationRunner} from '../../services/deviceIngress/rotationRunner';
import {SessionProof} from '../../services/deviceIngress/sessionProof';
import {CONN_METRIC} from '../../types/deviceConnectionMetrics.types';
import {deviceKeysChecked} from '../../utils/deviceIngress/authMethods';

import type {RotationJob} from '../../types/deviceIngress/deviceConnectionRotationJobRepository.types';

const LEADER_NAME = 'device-ingress-rotation-worker';

interface RotationTickDeps {
    requirePublicWsBaseUrl: () => string;
    markStaleSentWaiting: (input: {
        olderThanMs: number;
    }) => Promise<RotationJob[]>;
    countJobsInState: (state: 'sent') => Promise<number>;
    claimQueuedJobs: (input: {
        limit: number;
        staleClaimMs: number;
    }) => Promise<RotationJob[]>;
    runJob: (job: RotationJob) => Promise<RotationJob | null>;
    inFlight: () => number;
    waitCapMs: () => number;
    staleClaimMs: () => number;
    keysChecked: () => boolean;
}

type RotationWorkerStartState = 'ok' | 'disabled' | 'no_public_ws_base_url';

/** Background work with a start and a stop, as the app boot drives it. */
interface DeviceIngressRotationBackgroundWork {
    start(): Promise<void>;
    stop(): void;
}

@Injectable()
export class DeviceIngressRotationWorker
    implements DeviceIngressRotationBackgroundWork
{
    private readonly logger = getLogger('device-ingress-rotation');

    // Logged once per process: repeating each poll would drown the log for a config-only fix
    private warnedKeysNotChecked = false;

    private readonly liveDeps: RotationTickDeps = {
        requirePublicWsBaseUrl,
        markStaleSentWaiting,
        countJobsInState,
        claimQueuedJobs,
        runJob: (job) =>
            this.runner.runRotationJob(job, {
                jobs: {
                    setJobState,
                    recordJobCredential,
                    resumeRecordedJob,
                    findOpenJobByCredential
                },
                credentials: {
                    createCredential,
                    updateCredentialState,
                    finalizeCredentialRotation
                },
                identities: {getIdentity},
                getDevice: (externalId) =>
                    this.devicesRegistry.getDevice(externalId),
                isProvenSession: (externalId) =>
                    this.sessionProof.isProvenSession(externalId),
                onUnverified: (job, externalId) =>
                    this.noteUnverifiedRotation(job, externalId),
                sendTimeoutMs: () => tuning.deviceIngress.rotationSendTimeoutMs
            }),
        inFlight: () => tuning.deviceIngress.rotationInFlight,
        waitCapMs: () => this.waitCapMs(),
        // Four send timeouts: twice the parallel cap, so a slow tick is not taken for a dead one
        staleClaimMs: () => tuning.deviceIngress.rotationSendTimeoutMs * 4,
        keysChecked: () =>
            deviceKeysChecked({
                enabled: tuning.deviceIngress.enabled,
                enforcementMode: tuning.deviceIngress.enforcementMode
            })
    };

    private readonly worker: LeaderPollHandle;

    constructor(
        private readonly runner: DeviceIngressRotationRunner,
        private readonly sessionProof: SessionProof,
        private readonly leaderPollWorker: LeaderPollWorker,
        private readonly devicesRegistry: DevicesRegistryFacade,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {
        this.worker = this.leaderPollWorker.createLeaderPollWorker({
            leaderName: LEADER_NAME,
            logger: this.logger,
            pollIntervalMs: () => tuning.deviceIngress.rotationPollMs,
            tick: () => this.runRotationTick(this.liveDeps)
        });
    }

    public async runRotationTick(deps: RotationTickDeps): Promise<number> {
        // Fail the whole tick: an unset base URL would mint an unreachable credential then revoke it
        deps.requirePublicWsBaseUrl();
        const waited = await deps.markStaleSentWaiting({
            olderThanMs: deps.waitCapMs()
        });
        if (waited.length > 0) {
            this.logger.info(
                '%d rotation jobs moved to waiting',
                waited.length
            );
        }
        if (!deps.keysChecked()) {
            if (!this.warnedKeysNotChecked) {
                this.warnedKeysNotChecked = true;
                this.logger.warn(
                    'rotation jobs wait: this server does not check device keys'
                );
            }
            return 0;
        }
        const busy = await deps.countJobsInState('sent');
        const free = deps.inFlight() - busy;
        if (free <= 0) return 0;
        const jobs = await deps.claimQueuedJobs({
            limit: free,
            staleClaimMs: deps.staleClaimMs()
        });
        if (jobs.length === 0) return 0;
        const results = await runBoundedParallel({
            tasks: jobs,
            run: deps.runJob,
            concurrency: free,
            perTaskTimeoutMs: tuning.deviceIngress.rotationSendTimeoutMs * 2,
            label: 'device-ingress-rotation'
        });
        this.logRejections(jobs, results);
        return jobs.length;
    }

    public noteUnverifiedRotation(
        job: RotationJob,
        externalId: string,
        audit: typeof logDeviceIngressAudit = logDeviceIngressAudit
    ): void {
        this.observabilityRecorder.incrementCounter(
            CONN_METRIC.deviceWsUnverifiedTotal
        );
        this.logger.warn(
            'rotation job %s: %s does not verify the Fleet certificate',
            job.id,
            externalId
        );
        void audit({
            kind: 'rotation_job_state_changed',
            organizationId: job.organizationId,
            actor: 'system',
            subjectId: job.id,
            details: {warning: 'tls_unverified', reportedExternalId: externalId}
        }).catch((err) =>
            this.logger.warn('tls_unverified audit failed', {err})
        );
    }

    public rotationWorkerStartState(): RotationWorkerStartState {
        if (!tuning.deviceIngress.rotationEnabled) return 'disabled';
        if (!tuning.deviceIngress.publicWsBaseUrl.trim()) {
            return 'no_public_ws_base_url';
        }
        return 'ok';
    }

    public async start(): Promise<void> {
        const state = this.rotationWorkerStartState();
        if (state === 'disabled') return;
        // Warn once at boot instead of throwing from every tick forever.
        if (state === 'no_public_ws_base_url') {
            this.logger.warn(
                'device ingress rotation stays off until FM_DEVICE_INGRESS_PUBLIC_WS_BASE_URL is set'
            );
            return;
        }
        await this.worker.start();
    }

    public stop(): void {
        this.worker.stop();
    }

    public async __tickForTests(): Promise<void> {
        await this.worker.tickOnce();
    }

    private logRejections(
        jobs: readonly RotationJob[],
        results: readonly PromiseSettledResult<RotationJob | null>[]
    ): void {
        for (const [index, result] of results.entries()) {
            if (result.status !== 'rejected') continue;
            this.logger.error('rotation job %s failed', jobs[index]?.id, {
                err: result.reason
            });
        }
    }

    private waitCapMs(): number {
        return tuning.deviceIngress.rotationWaitCapMinutes * 60_000;
    }
}
