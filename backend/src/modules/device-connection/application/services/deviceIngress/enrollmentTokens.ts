import {tuning} from '@platform/config/tuning';
import {DomainError} from '@platform/shared/errors/domainError';

import {
    enrollmentUrl,
    expiresAt
} from '../../utils/deviceConnectionEnrollmentTokens.util';
import {requirePublicWsBaseUrl} from './publicWsBaseUrl';
import {createRawIngressToken, hashIngressToken} from './tokenHash';

import type {DeviceIngressProfileId} from '@contracts/deviceIngress';
import type {CreatedEnrollmentToken} from '../../types/deviceConnectionEnrollmentTokens.types';
import type {
    CreateEnrollmentTokenInput,
    EnrollmentToken
} from '../../types/deviceIngress/deviceConnectionDeviceIngressRepository.types';

// Device-agnostic enrollment token: writes to the enrollment table, no identity
interface CreateEnrollmentTokenRepository {
    createEnrollmentToken(
        input: CreateEnrollmentTokenInput
    ): Promise<EnrollmentToken>;
}

export async function createEnrollmentToken(input: {
    organizationId: string;
    validityMinutes: number;
    maxUses: number;
    preferredProfileId: DeviceIngressProfileId | null;
    createdBy: string | null;
    repository: CreateEnrollmentTokenRepository;
}): Promise<CreatedEnrollmentToken> {
    const publicWsBaseUrl = requirePublicWsBaseUrl();
    const raw = createRawIngressToken();
    const token = await insertEnrollmentToken({
        input,
        tokenHash: hashIngressToken(raw.token),
        tokenPrefix: raw.prefix
    });
    return {
        token,
        tokenOnce: raw.token,
        url: enrollmentUrl(publicWsBaseUrl, raw.token)
    };
}

async function insertEnrollmentToken(params: {
    input: {
        organizationId: string;
        validityMinutes: number;
        maxUses: number;
        preferredProfileId: DeviceIngressProfileId | null;
        createdBy: string | null;
        repository: CreateEnrollmentTokenRepository;
    };
    tokenHash: string;
    tokenPrefix: string;
}): Promise<EnrollmentToken> {
    try {
        return await params.input.repository.createEnrollmentToken({
            organizationId: params.input.organizationId,
            tokenHash: params.tokenHash,
            tokenPrefix: params.tokenPrefix,
            preferredProfileId: params.input.preferredProfileId,
            maxUses: params.input.maxUses,
            notAfter: expiresAt(params.input.validityMinutes).toISOString(),
            createdBy: params.input.createdBy,
            activeCap: tuning.deviceIngress.enrollmentMaxActivePerOrg,
            validityMinutes: params.input.validityMinutes
        });
    } catch (error) {
        if (isActiveCapError(error)) throw activeCapError();
        throw error;
    }
}

function isActiveCapError(error: unknown): boolean {
    return (
        error instanceof Error &&
        error.message === 'enrollment_token_active_cap'
    );
}

function activeCapError(): DomainError {
    return new DomainError('RateLimitExceeded', {
        details: {
            reason: 'enrollment_token_active_cap',
            limit: tuning.deviceIngress.enrollmentMaxActivePerOrg
        }
    });
}
