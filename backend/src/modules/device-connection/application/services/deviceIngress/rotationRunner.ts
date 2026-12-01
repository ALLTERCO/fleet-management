import {Injectable} from '@nestjs/common';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {getLogger} from '@platform/shared/services/logging/logger';

import {announceJobMove, moveJob} from './rotationJobMove';
import {tokenServerUrl} from './serverUrl';
import {
    createPendingTokenCredential,
    TokenCredentials
} from './tokenCredentials';

import type {
    findOpenJobByCredential,
    recordJobCredential,
    resumeRecordedJob,
    setJobState
} from '../../../adapters/repositories/deviceIngress/rotationJobRepository';
import type {DeviceIngressIdentity} from '../../types/deviceIngress/deviceConnectionDeviceIngressRepository.types';
import type {RotationJobMoveDeps} from '../../types/deviceIngress/deviceConnectionRotationJobMove.types';
import type {RotationJob} from '../../types/deviceIngress/deviceConnectionRotationJobRepository.types';
import type {
    LiveDevice,
    RotationRunnerDeps
} from '../../types/deviceIngress/deviceConnectionRotationRunner.types';

/** One rotation job run against a live device, as the rotation worker runs it. */
interface DeviceIngressRotationJobRun {
    runRotationJob(
        job: RotationJob,
        deps: RotationRunnerDeps
    ): Promise<RotationJob | null>;
}

@Injectable()
export class DeviceIngressRotationRunner
    implements DeviceIngressRotationJobRun
{
    private readonly logger = getLogger('device-ingress-rotation');

    public constructor(
        private readonly tokenCredentials: TokenCredentials,
        private readonly recorder: ObservabilityRecorder
    ) {}

    private moveDeps(deps: RotationRunnerDeps): RotationJobMoveDeps {
        return {setJobState: deps.jobs.setJobState, recorder: this.recorder};
    }

    public async runRotationJob(
        job: RotationJob,
        deps: RotationRunnerDeps
    ): Promise<RotationJob | null> {
        if (job.newCredentialId) return this.resumeRecordedKey(job, deps);
        const identity = await deps.identities.getIdentity({
            organizationId: job.organizationId,
            id: job.identityId
        });
        const externalId = identity?.expectedExternalId ?? null;
        const device = externalId ? deps.getDevice(externalId) : undefined;
        // No live socket means no way to hand over the new key, so never mint one.
        if (!device || !externalId) {
            this.logger.warn(
                'rotation job %s offline: %s',
                job.id,
                this.offlineReason(identity, externalId)
            );
            return moveJob(job, this.moveDeps(deps), 'failed', {
                errorCode: 'offline'
            });
        }
        if (!deps.isProvenSession(externalId)) {
            this.logger.warn(
                'rotation job %s refused: session for %s is not proven',
                job.id,
                externalId
            );
            return moveJob(job, this.moveDeps(deps), 'failed', {
                errorCode: 'session_unproven'
            });
        }
        await this.warnIfUnverified(job, device, externalId, deps);
        const credential = await deps.jobs.recordJobCredential({
            jobId: job.id,
            mint: (repository) =>
                createPendingTokenCredential({
                    organizationId: job.organizationId,
                    identityId: job.identityId,
                    repository
                })
        });
        // Settled or already holding a key since the claim; that owner finishes it.
        if (!credential) return null;
        const sent = await this.sendNewAddress(
            device,
            externalId,
            credential.tokenOnce,
            deps
        );
        if (!sent) {
            await this.cancelNewKeySafely(job, credential.id, deps);
            return moveJob(job, this.moveDeps(deps), 'failed', {
                errorCode: 'send_failed',
                newCredentialId: credential.id
            });
        }
        const moved = await moveJob(job, this.moveDeps(deps), 'sent', {
            newCredentialId: credential.id,
            markSent: true
        });
        if (moved) return moved;
        // A re-claim that resumed this job already holds the key open; keep it.
        const open = await deps.jobs.findOpenJobByCredential({
            credentialId: credential.id
        });
        if (open?.side === 'new' && open.job.id === job.id) return open.job;
        // A cancel mid-send owns the job; the key just minted must not stay usable
        this.logger.warn(
            'rotation job %s was settled during the send; revoking key %s',
            job.id,
            credential.id
        );
        await this.cancelNewKeySafely(job, credential.id, deps);
        return null;
    }

    // Warning only, never a gate: rotating is how a leaked old key is cut off
    private async warnIfUnverified(
        job: RotationJob,
        device: LiveDevice,
        externalId: string,
        deps: RotationRunnerDeps
    ): Promise<void> {
        try {
            const config = (await device.sendRPC(
                'Ws.GetConfig',
                {},
                false,
                AbortSignal.timeout(deps.sendTimeoutMs())
            )) as {ssl_ca?: unknown} | undefined;
            if (config?.ssl_ca === '*') deps.onUnverified(job, externalId);
        } catch (err) {
            this.logger.debug('rotation job %s could not read ssl_ca', job.id, {
                err
            });
        }
    }

    // The device may hold the recorded key: revoking could lock it out, minting would orphan it.
    private async resumeRecordedKey(
        job: RotationJob,
        deps: RotationRunnerDeps
    ): Promise<RotationJob | null> {
        const resumed = await deps.jobs.resumeRecordedJob({id: job.id});
        if (resumed) {
            this.logger.warn(
                'rotation job %s resumed with its recorded key %s',
                job.id,
                job.newCredentialId
            );
            await announceJobMove(job, 'sent', this.recorder);
            return resumed;
        }
        // The job moved on, or its key is not pending any more so no device can use it
        return moveJob(job, this.moveDeps(deps), 'failed', {
            errorCode: 'send_failed'
        });
    }

    private offlineReason(
        identity: DeviceIngressIdentity | null,
        externalId: string | null
    ): string {
        if (!identity) return 'identity not found';
        if (!externalId) return 'identity has no external id';
        return `no live socket for ${externalId}`;
    }

    private async sendNewAddress(
        device: LiveDevice,
        externalId: string,
        token: string,
        deps: RotationRunnerDeps
    ): Promise<boolean> {
        try {
            await device.sendRPC(
                'Ws.SetConfig',
                {
                    config: {
                        enable: true,
                        server: tokenServerUrl(externalId, token)
                    }
                },
                false,
                AbortSignal.timeout(deps.sendTimeoutMs())
            );
            return true;
        } catch (err) {
            this.logger.warn('rotation send failed for %s', externalId, {err});
            return false;
        }
    }

    private async cancelNewKeySafely(
        job: RotationJob,
        credentialId: string,
        deps: RotationRunnerDeps
    ): Promise<void> {
        try {
            await this.tokenCredentials.cancelCredentialRotation({
                organizationId: job.organizationId,
                params: {credentialId},
                repository: deps.credentials
            });
        } catch (err) {
            this.logger.error('rotation cancel failed job=%s', job.id, {err});
        }
    }
}
