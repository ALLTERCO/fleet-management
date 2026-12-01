import {
    type DeviceIngressIdentityCreateParams,
    type DeviceIngressIdentityState,
    type DeviceIngressSetupPlanParams
} from '@contracts/deviceIngress';
import {DomainError} from '@platform/shared/errors/domainError';

import {getConfigTemplate} from './deviceIngress/configTemplates';
import {riskForIngress, riskMatchesIngress} from './deviceIngress/riskPolicy';

import type {Caller} from '@platform/rpc/Caller';
import type {DeviceIngressCertificateExport} from '../types/component/deviceConnectionDeviceIngressComponent.types';
import type {DeviceIngressSetupSession} from '../types/deviceIngress/deviceConnectionDeviceIngressRepository.types';
import type {RotationCandidate} from '../types/deviceIngress/deviceConnectionRotationJobRepository.types';

export const DEVICE_INGRESS_COLLECTION = () => undefined;

/** The token the module provides the component's collaborators under. */
export const DEVICE_INGRESS_DEPS = Symbol('DEVICE_INGRESS_DEPS');

export function certificateIdFromBundle(
    bundle: Record<string, unknown>
): string | null {
    const certificates = bundle.certificates;
    if (
        !certificates ||
        typeof certificates !== 'object' ||
        Array.isArray(certificates)
    ) {
        return null;
    }
    const certificateId = (certificates as {certificateId?: unknown})
        .certificateId;
    return typeof certificateId === 'string' ? certificateId : null;
}

export function certificateRequiresClientKeyFromBundle(
    bundle: Record<string, unknown>
): boolean {
    const certificates = bundle.certificates;
    if (
        !certificates ||
        typeof certificates !== 'object' ||
        Array.isArray(certificates)
    ) {
        return false;
    }
    return (
        (certificates as {requiresClientKey?: unknown}).requiresClientKey ===
        true
    );
}

export function setupSessionExpired(
    session: DeviceIngressSetupSession
): boolean {
    return Date.parse(session.expiresAt) < Date.now();
}

export function actorFor(sender: Caller): string {
    return sender.getUser()?.username ?? sender.getUser()?.userId ?? 'unknown';
}

export function assertCertificatePrivateKey(
    certificate: DeviceIngressCertificateExport,
    options: {requireClientKey: boolean}
): void {
    if (options.requireClientKey && !certificate.privateKeyPem) {
        throw DomainError.invalidParams(
            'certificate private key is required for install bundle'
        );
    }
}

export function assertRiskPolicy(
    input: DeviceIngressIdentityCreateParams
): void {
    if (riskMatchesIngress(input)) return;
    throw DomainError.invalidParams(
        `riskLevel must be ${riskForIngress(input)} for ${input.securityModel}/${input.transport}`
    );
}

export function identityEnableConflict(
    id: string,
    status: DeviceIngressIdentityState
): DomainError {
    return new DomainError('ResourceConflict', {
        message: `ingress identity is ${status} and cannot be enabled`,
        details: {
            resourceType: 'deviceIngress.identity',
            identifier: id,
            status
        }
    });
}

export function rotationJobConflict(id: string, state: string): DomainError {
    return new DomainError('ResourceConflict', {
        message: `rotation job is ${state}`,
        details: {
            resourceType: 'deviceIngress.rotationJob',
            identifier: id,
            state
        }
    });
}

// Every identity must be active with one active token key and no open job.
export function assertRotationCandidates(
    candidates: RotationCandidate[]
): void {
    const blocked = candidates.filter(
        (c) =>
            c.identityStatus !== 'active' ||
            !c.activeTokenCredentialId ||
            c.hasOpenJob
    );
    if (blocked.length === 0) return;
    throw new DomainError('ResourceConflict', {
        message: 'some identities cannot be rotated',
        details: {
            resourceType: 'deviceIngress.identity',
            blocked: blocked.map((c) => ({
                identityId: c.identityId,
                reason: c.hasOpenJob
                    ? 'already_rotating'
                    : c.identityStatus !== 'active'
                      ? 'identity_not_active'
                      : 'no_active_token'
            }))
        }
    });
}

function shouldIssueCertificate(params: DeviceIngressSetupPlanParams): boolean {
    return params.issueCertificate === true;
}

export function usesCertificateProvisioning(
    params: DeviceIngressSetupPlanParams
): boolean {
    return Boolean(
        params.certificateId ||
            params.certificateCsrPem ||
            shouldIssueCertificate(params)
    );
}

export function assertCertificateProvisioningRequest(
    params: DeviceIngressSetupPlanParams
): void {
    if (!usesCertificateProvisioning(params)) return;
    if (!params.preferredProfileId) {
        throw DomainError.invalidParams(
            'certificate provisioning requires a certificate ingress profile'
        );
    }
    const profile = getConfigTemplate(params.preferredProfileId);
    if (profile.securityModel !== 'certificate') {
        throw DomainError.invalidParams(
            'certificate provisioning requires a certificate ingress profile'
        );
    }
    if (certificateSourceCount(params) <= 1) return;
    throw DomainError.invalidParams(
        'choose one certificate source: certificateId, certificateCsrPem, or issueCertificate'
    );
}

function certificateSourceCount(params: DeviceIngressSetupPlanParams): number {
    return [
        Boolean(params.certificateId),
        Boolean(params.certificateCsrPem),
        shouldIssueCertificate(params)
    ].filter(Boolean).length;
}
