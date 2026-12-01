import type {
    OperationJobCapabilitiesResponse,
    OperationJobKind,
    OperationJobSnapshot
} from '@contracts/job';
import type {IdentityAccessFacade} from '@modules/identity-access/public/facade/identityAccess.facade';
import type {Caller} from '@platform/rpc/Caller';
import type {JobAuthority} from '../../public/types/organization.types';
import type {JobControlContext} from '../types/organizationJobRepository.types';

type JobContextReader = (query: {
    tenantId: string;
    jobId: string;
    kind: OperationJobKind;
}) => Promise<JobControlContext | undefined>;

type JobAuthorityCheck = (
    authority: JobAuthority,
    tenantId: string,
    deviceIds: string[]
) => Promise<boolean>;

/** Builds the job capability check from the job context read and the authority check, as `createJobRepository` builds the reads. */
export function createJobCapabilities(
    getJobControlContext: JobContextReader,
    jobAuthorityAllowsAllTargets: JobAuthorityCheck
) {
    return async (
        identityAccess: IdentityAccessFacade,
        job: OperationJobSnapshot,
        tenantId: string,
        requester: Caller
    ): Promise<OperationJobCapabilitiesResponse> => {
        const context = await getJobControlContext({
            tenantId,
            jobId: job.id,
            kind: job.kind
        });
        const authorityCurrent = Boolean(
            context?.authority &&
                (await jobAuthorityAllowsAllTargets(
                    context.authority,
                    tenantId,
                    context.deviceIds
                ))
        );
        const operation =
            context?.authority?.kind === 'user'
                ? context.authority.operation
                : 'execute';
        const requesterCurrent = Boolean(
            context &&
                context.deviceIds.length > 0 &&
                (
                    await Promise.all(
                        context.deviceIds.map((deviceId) =>
                            identityAccess.canPerformComponentOperationAsync(
                                requester,
                                'devices',
                                operation,
                                deviceId
                            )
                        )
                    )
                ).every(identityAccess.isComponentPermissionAllowed)
        );
        return jobCapabilitiesResponse(job, authorityCurrent, requesterCurrent);
    };
}

function jobCapabilitiesResponse(
    job: OperationJobSnapshot,
    authorityCurrent: boolean,
    requesterCurrent: boolean
): OperationJobCapabilitiesResponse {
    const control = job.control;
    const cancelable = Boolean(
        control &&
            requesterCurrent &&
            (control.state === 'stopped' ||
                (control.state !== 'completed' &&
                    (control.queuedCount > 0 || control.claimedCount > 0)))
    );
    const resumable = Boolean(
        control &&
            authorityCurrent &&
            requesterCurrent &&
            control.state === 'stopped' &&
            control.stoppedCount > 0 &&
            control.unresolvedCount === 0
    );
    const authorityReason = authorityCurrent
        ? undefined
        : 'initiating authority is no longer current';
    return {
        kind: job.kind,
        inspect: {supported: true},
        cancel: cancelable
            ? {supported: true}
            : {
                  supported: false,
                  reason: requesterCurrent
                      ? 'no undispatched work can be stopped'
                      : 'requester no longer has authority for every target'
              },
        resume: resumable
            ? {supported: true}
            : {
                  supported: false,
                  reason:
                      (!requesterCurrent
                          ? 'requester no longer has authority for every target'
                          : authorityReason) ??
                      (control?.unresolvedCount
                          ? 'job has dispatched work with an unknown outcome'
                          : 'no safely stopped undispatched work can be resumed')
              }
    };
}
