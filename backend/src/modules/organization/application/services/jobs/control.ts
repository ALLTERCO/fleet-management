import {identityAccess} from '@modules/identity-access/public/facade/identityAccess.facade';
import {Injectable} from '@nestjs/common';
import {callerFromFields} from '@platform/rpc/callerFactory';

import {getActiveScopedPat} from '../../../../identity-access/application/services/user/tokenStore';
import {FLEET_ROLES} from '../../../../identity-access/application/utils/authz/coarse';
import {identityDirectory} from '../../../../identity-access/application/utils/identity';
import {readyJobsControl} from '../ports/jobsControl.slot';
import {assertOrganizationWritable} from '../ports/writeFence.slot';

import type {Caller} from '@platform/rpc/Caller';
import type {JobAuthority} from '../../../public/types/organization.types';

type SystemAuthorityChecker = (
    authority: Extract<JobAuthority, {kind: 'system'}>,
    deviceId: string
) => boolean | Promise<boolean>;

/** What JobsControl offers its takers. */
interface JobsControlContract
    extends Pick<
        JobsControl,
        | '__setJobAuthorityDependenciesForTests'
        | 'registerSystemJobAuthorityChecker'
        | 'snapshotJobAuthority'
        | 'firmwareAutoUpdateAuthority'
        | 'restoreCurrentUserAuthority'
        | 'jobAuthorityAllowsDispatch'
        | 'jobAuthorityAllowsAllTargets'
    > {}

@Injectable()
export class JobsControl implements JobsControlContract {
    private static readonly defaultAuthorityDependencies = {
        userAccountActive: (userId: string) =>
            identityDirectory.userAccountActive(userId),
        userBelongsToTenant: (query: {userId: string; tenantId: string}) =>
            identityDirectory.userBelongsToTenant(query),
        getActiveScopedPat
    };

    private systemAuthorityChecker: SystemAuthorityChecker | null = null;

    private authorityDependencies = JobsControl.defaultAuthorityDependencies;

    __setJobAuthorityDependenciesForTests(
        dependencies: Partial<
            typeof JobsControl.defaultAuthorityDependencies
        > | null
    ): void {
        this.authorityDependencies = dependencies
            ? {...JobsControl.defaultAuthorityDependencies, ...dependencies}
            : JobsControl.defaultAuthorityDependencies;
    }

    registerSystemJobAuthorityChecker(checker: SystemAuthorityChecker): void {
        this.systemAuthorityChecker = checker;
    }

    snapshotJobAuthority(
        sender: Caller,
        tenantId: string,
        operation: 'update' | 'execute'
    ): Extract<JobAuthority, {kind: 'user'}> {
        const userId = sender.getUserId();
        if (!userId || sender.isTrusted()) {
            throw new Error(
                'A persistent job requires an authenticated user authority'
            );
        }
        return {
            kind: 'user',
            tenantId,
            userId,
            username: sender.getUser()?.username,
            credentialId: sender.getCredentialId(),
            credentialBoundary: sender.getCredentialBoundary(),
            operation,
            sourceIp: sender.getSourceIp()
        };
    }

    firmwareAutoUpdateAuthority(
        tenantId: string,
        channel: 'stable' | 'beta'
    ): JobAuthority {
        return {
            kind: 'system',
            tenantId,
            service: 'firmware-auto-update',
            channel
        };
    }

    async restoreCurrentUserAuthority(
        authority: Extract<JobAuthority, {kind: 'user'}>
    ): Promise<Caller | null> {
        if (
            !(await this.authorityDependencies.userAccountActive(
                authority.userId
            ))
        ) {
            return null;
        }
        if (
            !(await this.authorityDependencies.userBelongsToTenant({
                userId: authority.userId,
                tenantId: authority.tenantId
            }))
        ) {
            return null;
        }
        let credentialBoundary = authority.credentialBoundary;
        if (authority.credentialId) {
            const credential =
                await this.authorityDependencies.getActiveScopedPat(
                    authority.credentialId
                );
            if (
                !credential ||
                credential.tenantId !== authority.tenantId ||
                credential.userId !== authority.userId
            ) {
                return null;
            }
            credentialBoundary = credential.boundaryScope;
        }
        const sender = callerFromFields({
            // Rights come from the user's assignments, loaded just below.
            permissions: [],
            roles: [FLEET_ROLES.NONE],
            username: authority.username,
            userId: authority.userId,
            organizationId: authority.tenantId,
            credentialId: authority.credentialId,
            credentialBoundary,
            mfaPresent: false,
            sourceIp: authority.sourceIp,
            principalType: authority.credentialId ? 'service_user' : 'user'
        });
        await sender.loadV2EffectiveShape();
        return sender;
    }

    async jobAuthorityAllowsDispatch(
        authority: JobAuthority,
        tenantId: string,
        deviceId: string
    ): Promise<boolean> {
        try {
            if (authority.tenantId !== tenantId) return false;
            await assertOrganizationWritable(tenantId);
            if (authority.kind === 'system') {
                return (
                    authority.service === 'firmware-auto-update' &&
                    this.systemAuthorityChecker !== null &&
                    (await this.systemAuthorityChecker(authority, deviceId))
                );
            }
            const sender = await this.restoreCurrentUserAuthority(authority);
            if (!sender) return false;
            return identityAccess.isComponentPermissionAllowed(
                await identityAccess.canPerformComponentOperationAsync(
                    sender,
                    'devices',
                    authority.operation,
                    deviceId
                )
            );
        } catch {
            return false;
        }
    }

    async jobAuthorityAllowsAllTargets(
        authority: JobAuthority,
        tenantId: string,
        deviceIds: readonly string[]
    ): Promise<boolean> {
        for (const deviceId of deviceIds) {
            if (
                !(await this.jobAuthorityAllowsDispatch(
                    authority,
                    tenantId,
                    deviceId
                ))
            ) {
                return false;
            }
        }
        return deviceIds.length > 0;
    }
}

export function __setJobAuthorityDependenciesForTests(
    ...args: Parameters<JobsControl['__setJobAuthorityDependenciesForTests']>
): ReturnType<JobsControl['__setJobAuthorityDependenciesForTests']> {
    return readyJobsControl().__setJobAuthorityDependenciesForTests(...args);
}

export function registerSystemJobAuthorityChecker(
    ...args: Parameters<JobsControl['registerSystemJobAuthorityChecker']>
): ReturnType<JobsControl['registerSystemJobAuthorityChecker']> {
    return readyJobsControl().registerSystemJobAuthorityChecker(...args);
}

export function snapshotJobAuthority(
    ...args: Parameters<JobsControl['snapshotJobAuthority']>
): ReturnType<JobsControl['snapshotJobAuthority']> {
    return readyJobsControl().snapshotJobAuthority(...args);
}

export function firmwareAutoUpdateAuthority(
    ...args: Parameters<JobsControl['firmwareAutoUpdateAuthority']>
): ReturnType<JobsControl['firmwareAutoUpdateAuthority']> {
    return readyJobsControl().firmwareAutoUpdateAuthority(...args);
}

export function restoreCurrentUserAuthority(
    ...args: Parameters<JobsControl['restoreCurrentUserAuthority']>
): ReturnType<JobsControl['restoreCurrentUserAuthority']> {
    return readyJobsControl().restoreCurrentUserAuthority(...args);
}

export function jobAuthorityAllowsDispatch(
    ...args: Parameters<JobsControl['jobAuthorityAllowsDispatch']>
): ReturnType<JobsControl['jobAuthorityAllowsDispatch']> {
    return readyJobsControl().jobAuthorityAllowsDispatch(...args);
}

export function jobAuthorityAllowsAllTargets(
    ...args: Parameters<JobsControl['jobAuthorityAllowsAllTargets']>
): ReturnType<JobsControl['jobAuthorityAllowsAllTargets']> {
    return readyJobsControl().jobAuthorityAllowsAllTargets(...args);
}
