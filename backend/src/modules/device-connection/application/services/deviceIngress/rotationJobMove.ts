import {ROTATION_ACTOR} from '../../utils/deviceConnectionRotationJobMove.util';
import {logDeviceIngressAudit} from './audit';
import {recordRotationJobMetric} from './metrics';

import type {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import type {RotationJobMoveDeps} from '../../types/deviceIngress/deviceConnectionRotationJobMove.types';
import type {RotationJob} from '../../types/deviceIngress/deviceConnectionRotationJobRepository.types';
import type {
    RotationJobErrorCode,
    RotationJobState
} from '../../types/deviceIngress/deviceConnectionRotationJobState.types';

export async function moveJob(
    job: RotationJob,
    deps: RotationJobMoveDeps,
    to: RotationJobState,
    extra: {
        errorCode?: RotationJobErrorCode;
        newCredentialId?: string;
        markSent?: boolean;
    } = {}
): Promise<RotationJob | null> {
    // The write is state-checked, so a racing hook that already moved the job wins.
    const moved = await deps.setJobState({
        id: job.id,
        from: job.state,
        to,
        ...extra
    });
    if (!moved) return null;
    await announceJobMove(job, to, deps.recorder, extra.errorCode);
    return moved;
}

// Metric plus audit for a job that already moved, however it was written.
export async function announceJobMove(
    job: RotationJob,
    to: RotationJobState,
    recorder: ObservabilityRecorder,
    errorCode?: RotationJobErrorCode
): Promise<void> {
    recordRotationJobMetric(to, recorder);
    await logDeviceIngressAudit({
        kind: 'rotation_job_state_changed',
        organizationId: job.organizationId,
        actor: ROTATION_ACTOR,
        subjectId: job.identityId,
        details: {
            jobId: job.id,
            batchId: job.batchId,
            from: job.state,
            to,
            errorCode: errorCode ?? null
        }
    });
}
