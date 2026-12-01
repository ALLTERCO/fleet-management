import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {getLogger} from '@platform/shared/services/logging/logger';
import {formatError} from '@platform/shared/utils/formatError';

import {
    findOpenJobByCredential,
    settleJobFinalized,
    settleJobRevokingKey
} from '../../../adapters/repositories/deviceIngress/rotationJobRepository';
import {ConnectionRegistry} from './connectionRegistry';
import {DeviceTrustCache} from './deviceTrustCache';
import {announceJobMove} from './rotationJobMove';

import type {RotationJob} from '../../types/deviceIngress/deviceConnectionRotationJobRepository.types';

interface RotationHookDeps {
    findOpenJobByCredential: typeof findOpenJobByCredential;
    settleJobFinalized: (input: {
        jobId: string;
        newCredentialId: string;
    }) => Promise<RotationJob | null>;
    settleJobRevokingKey: typeof settleJobRevokingKey;
    invalidateCredential: DeviceTrustCache['invalidateCredential'];
    invalidateIdentity: DeviceTrustCache['invalidateIdentity'];
    closeCredentialConnections: ConnectionRegistry['closeCredentialConnections'];
}

type RotationSettleOutcome = 'finalized' | 'failed' | 'none';

/** What RotationHandshakeHook offers its takers. */
interface RotationHandshakeHookContract
    extends Pick<
        RotationHandshakeHook,
        'settleRotationOnAccept' | 'settleRotationOnAcceptSafely'
    > {}

@Injectable()
export class RotationHandshakeHook implements RotationHandshakeHookContract {
    private readonly logger = getLogger('device-ingress-rotation');

    public constructor(
        private readonly registry: ConnectionRegistry,
        private readonly trustCache: DeviceTrustCache,
        private readonly recorder: ObservabilityRecorder
    ) {}

    private readonly liveDeps: RotationHookDeps = {
        findOpenJobByCredential,
        settleJobFinalized: (input) => settleJobFinalized(input),
        settleJobRevokingKey: (input) => settleJobRevokingKey(input),
        invalidateCredential: (input) =>
            this.trustCache.invalidateCredential(input),
        invalidateIdentity: (identityId) =>
            this.trustCache.invalidateIdentity(identityId),
        closeCredentialConnections: (credentialId, reason) =>
            this.registry.closeCredentialConnections(credentialId, reason)
    };

    async settleRotationOnAccept(
        input: {
            organizationId: string;
            identityId: string;
            credentialId: string | null;
        },
        deps: RotationHookDeps = this.liveDeps
    ): Promise<RotationSettleOutcome> {
        if (!tuning.deviceIngress.rotationEnabled) return 'none';
        if (!input.credentialId) return 'none';
        const found = await deps.findOpenJobByCredential({
            credentialId: input.credentialId
        });
        if (!found) return 'none';
        // Cross-org rows never settle here; the handshake already scoped the accept.
        if (found.job.organizationId !== input.organizationId) return 'none';
        if (found.side === 'new') return this.finalize(found.job, deps);
        return this.failNotApplied(found.job, deps);
    }

    private async finalize(
        job: RotationJob,
        deps: RotationHookDeps
    ): Promise<RotationSettleOutcome> {
        // Side 'new' matched on this column, so it is never null here.
        if (!job.newCredentialId) return 'none';
        const settled = await deps.settleJobFinalized({
            jobId: job.id,
            newCredentialId: job.newCredentialId
        });
        // Another reconnect already settled this job; it owns the announcement.
        if (!settled) return 'none';
        await announceJobMove(job, 'finalized', this.recorder);
        await deps.invalidateCredential({
            credentialId: job.newCredentialId,
            identityId: job.identityId
        });
        await deps.invalidateIdentity(job.identityId);
        // Close only sockets still on the old key, never the device back on the new one
        deps.closeCredentialConnections(
            job.oldCredentialId,
            'credential_finalized'
        );
        return 'finalized';
    }

    private async failNotApplied(
        job: RotationJob,
        deps: RotationHookDeps
    ): Promise<RotationSettleOutcome> {
        // Ws.SetConfig applies only after restart, so an old-key reconnect while 'sent' is a blip
        if (job.state !== 'waiting') return 'none';
        const newCredentialId = job.newCredentialId;
        const settled = await deps.settleJobRevokingKey({
            jobId: job.id,
            newCredentialId,
            from: ['waiting'],
            to: 'failed',
            errorCode: 'not_applied'
        });
        // Another reconnect already settled this job; it owns the announcement.
        if (!settled) return 'none';
        await announceJobMove(job, 'failed', this.recorder, 'not_applied');
        // No new key was ever minted, so there is no credential cache to evict.
        if (newCredentialId) {
            await deps.invalidateCredential({
                credentialId: newCredentialId,
                identityId: job.identityId
            });
        }
        await deps.invalidateIdentity(job.identityId);
        if (newCredentialId) {
            deps.closeCredentialConnections(
                newCredentialId,
                'credential_rotation_cancelled'
            );
        }
        return 'failed';
    }

    // Fire-and-forget wrapper for the gate: a hook error must never block a device.
    settleRotationOnAcceptSafely(input: {
        organizationId: string;
        identityId: string;
        credentialId: string | null;
    }): void {
        void this.settleRotationOnAccept(input).catch((err) =>
            this.logger.error(
                'rotation settle failed identity=%s',
                input.identityId,
                {
                    err
                }
            )
        );
    }
}
