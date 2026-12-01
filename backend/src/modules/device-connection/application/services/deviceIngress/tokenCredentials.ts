import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {DomainError} from '@platform/shared/errors/domainError';

import {
    activeTokenConflict,
    isOneActiveViolation
} from '../../utils/deviceConnectionTokenCredentials.util';
import {ConnectionRegistry} from './connectionRegistry';
import {DeviceTrustCache} from './deviceTrustCache';
import {createRawIngressToken, hashIngressToken} from './tokenHash';

import type {
    DeviceIngressCredentialIdParams,
    DeviceIngressCredentialRotateParams
} from '@contracts/deviceIngress';
import type {DeviceIngressCredential} from '../../types/deviceIngress/deviceConnectionDeviceIngressRepository.types';
import type {
    CreateTokenCredentialRepository,
    TokenCredentialRepository
} from '../../types/deviceIngress/deviceConnectionTokenCredentials.types';

export async function createTokenCredential(input: {
    organizationId: string;
    identityId: string;
    validityDays?: number;
    repository: CreateTokenCredentialRepository;
}): Promise<DeviceIngressCredential & {tokenOnce: string}> {
    const raw = createRawIngressToken();
    const credential = await input.repository
        .createCredential({
            organizationId: input.organizationId,
            identityId: input.identityId,
            credentialType: 'token',
            state: 'active',
            tokenHash: hashIngressToken(raw.token),
            tokenPrefix: raw.prefix,
            notAfter: expiresAt(input.validityDays).toISOString()
        })
        .catch((err: unknown) => {
            if (isOneActiveViolation(err)) {
                throw activeTokenConflict(input.identityId);
            }
            throw err;
        });
    return {...credential, tokenOnce: raw.token};
}

export async function rotateTokenCredential(input: {
    organizationId: string;
    params: DeviceIngressCredentialRotateParams;
    repository: TokenCredentialRepository;
}): Promise<DeviceIngressCredential & {tokenOnce: string}> {
    return createPendingTokenCredential({
        organizationId: input.organizationId,
        identityId: input.params.identityId,
        validityDays: input.params.validityDays,
        repository: input.repository
    });
}

export async function createPendingTokenCredential(input: {
    organizationId: string;
    identityId: string;
    validityDays?: number;
    repository: CreateTokenCredentialRepository;
}): Promise<DeviceIngressCredential & {tokenOnce: string}> {
    const raw = createRawIngressToken();
    const credential = await input.repository.createCredential({
        organizationId: input.organizationId,
        identityId: input.identityId,
        credentialType: 'token',
        state: 'pending',
        tokenHash: hashIngressToken(raw.token),
        tokenPrefix: raw.prefix,
        notAfter: expiresAt(input.validityDays).toISOString()
    });
    return {...credential, tokenOnce: raw.token};
}

function expiresAt(validityDays: number | undefined): Date {
    const days = validityDays ?? tuning.deviceIngress.tokenValidityDays;
    return new Date(Date.now() + days * 86_400_000);
}

/** What TokenCredentials offers its takers. */
interface TokenCredentialsContract
    extends Pick<
        TokenCredentials,
        | 'finalizeCredentialRotation'
        | 'cancelCredentialRotation'
        | 'revokeCredential'
    > {}

@Injectable()
export class TokenCredentials implements TokenCredentialsContract {
    public constructor(
        private readonly registry: ConnectionRegistry,
        private readonly trustCache: DeviceTrustCache
    ) {}

    public async finalizeCredentialRotation(input: {
        organizationId: string;
        params: DeviceIngressCredentialIdParams;
        repository: TokenCredentialRepository;
    }): Promise<DeviceIngressCredential> {
        const credential = await input.repository.finalizeCredentialRotation({
            organizationId: input.organizationId,
            credentialId: input.params.credentialId
        });
        if (!credential) {
            throw DomainError.notFound(
                'deviceIngress.credential',
                input.params.credentialId
            );
        }
        await this.trustCache.invalidateCredential({
            credentialId: credential.id,
            identityId: credential.identityId
        });
        this.registry.closeIdentityConnections(
            credential.identityId,
            'credential_finalized'
        );
        return credential;
    }

    public async cancelCredentialRotation(input: {
        organizationId: string;
        params: DeviceIngressCredentialIdParams;
        repository: TokenCredentialRepository;
    }): Promise<DeviceIngressCredential> {
        const credential = await TokenCredentials.setCredentialState(
            input,
            'revoked'
        );
        await this.trustCache.invalidateCredential({
            credentialId: credential.id,
            identityId: credential.identityId
        });
        this.registry.closeCredentialConnections(
            input.params.credentialId,
            'credential_rotation_cancelled'
        );
        return credential;
    }

    public async revokeCredential(input: {
        organizationId: string;
        params: DeviceIngressCredentialIdParams;
        repository: TokenCredentialRepository;
    }): Promise<DeviceIngressCredential> {
        const credential = await TokenCredentials.setCredentialState(
            input,
            'revoked'
        );
        await this.trustCache.invalidateCredential({
            credentialId: credential.id,
            identityId: credential.identityId
        });
        this.registry.closeCredentialConnections(
            input.params.credentialId,
            'credential_revoked'
        );
        return credential;
    }

    private static async setCredentialState(
        input: {
            organizationId: string;
            params: DeviceIngressCredentialIdParams;
            repository: TokenCredentialRepository;
        },
        state: DeviceIngressCredential['state']
    ): Promise<DeviceIngressCredential> {
        const credential = await input.repository.updateCredentialState({
            organizationId: input.organizationId,
            credentialId: input.params.credentialId,
            state
        });
        if (!credential) {
            throw DomainError.notFound(
                'deviceIngress.credential',
                input.params.credentialId
            );
        }
        return credential;
    }
}
