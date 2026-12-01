import {riskForIngress} from './deviceIngress/riskPolicy';

import type {
    DeviceIngressIdentityState,
    DeviceIngressProfileId,
    DeviceIngressRejectionReason,
    DeviceIngressSecurityModel
} from '@contracts/deviceIngress';
import type {DeviceIngressLookupCredential} from '../types/deviceIngress/deviceConnectionDeviceIngressRepository.types';
import type {
    EvaluateHandshakeInput,
    HandshakeEvaluation,
    TrustedConnectionContext
} from '../types/deviceIngress/deviceConnectionHandshake.types';

export function fallbackId(input: EvaluateHandshakeInput): string {
    // Blank src is as unidentified as a missing one; must not collapse devices onto one key
    const reported = input.reportedExternalId?.trim();
    if (reported) return reported;
    return input.fallbackExternalId ?? 'unknown';
}

export function enrollmentWaitingRoom(
    input: EvaluateHandshakeInput,
    organizationId: string,
    preferredProfileId: DeviceIngressProfileId | null
): HandshakeEvaluation {
    return {
        result: 'waiting_room',
        entry: {
            reportedExternalId: fallbackId(input),
            observedTransport: input.observedTransport,
            securityModel: 'direct_token',
            authMethod: 'token',
            riskLevel: riskForIngress({
                securityModel: 'direct_token',
                transport: input.observedTransport
            }),
            trustedCa: false,
            organizationId,
            preferredProfileId,
            waitingRoomRecorded: true
        }
    };
}

export function certificateCnBindsDevice(
    subject: {commonName: string | null} | null,
    reportedExternalId: string | null
): boolean {
    const cn = subject?.commonName ?? null;
    return (
        cn !== null &&
        reportedExternalId !== null &&
        cn.toLowerCase() === reportedExternalId.toLowerCase()
    );
}

export function identityRejectionReason(
    status: DeviceIngressIdentityState
): DeviceIngressRejectionReason | null {
    if (status === 'disabled') return 'identity_disabled';
    if (status === 'quarantined') return 'operator_quarantine';
    if (status !== 'active') return 'device_not_bound';
    return null;
}

export function credentialRejectionReason(
    credential: DeviceIngressLookupCredential,
    kind: 'token' | 'certificate'
): DeviceIngressRejectionReason | null {
    const identityReason = identityRejectionReason(credential.identityStatus);
    if (identityReason) return identityReason;
    if (credential.state === 'revoked') return revokedReason(kind);
    if (credential.state === 'expired') return expiredReason(kind);
    if (credential.state === 'superseded') {
        return 'credential_replay_suspected';
    }
    if (isBeforeValidityWindow(credential)) return notYetValidReason(kind);
    if (isAfterValidityWindow(credential)) return expiredReason(kind);
    return null;
}

function revokedReason(
    kind: 'token' | 'certificate'
): DeviceIngressRejectionReason {
    return kind === 'certificate' ? 'certificate_revoked' : 'token_revoked';
}

function expiredReason(
    kind: 'token' | 'certificate'
): DeviceIngressRejectionReason {
    return kind === 'certificate' ? 'certificate_expired' : 'token_expired';
}

function notYetValidReason(
    kind: 'token' | 'certificate'
): DeviceIngressRejectionReason {
    return kind === 'certificate'
        ? 'certificate_not_yet_valid'
        : 'pending_token_not_finalized';
}

function isBeforeValidityWindow(
    credential: DeviceIngressLookupCredential
): boolean {
    return (
        credential.notBefore !== null &&
        Date.parse(credential.notBefore) > Date.now()
    );
}

function isAfterValidityWindow(
    credential: DeviceIngressLookupCredential
): boolean {
    return (
        credential.notAfter !== null &&
        Date.parse(credential.notAfter) < Date.now()
    );
}

export function unknownCredentialEvaluation(
    input: EvaluateHandshakeInput
): HandshakeEvaluation {
    if (!input.waitingRoomEnabled) return rejected(input, 'device_not_bound');
    return {
        result: 'waiting_room',
        entry: {
            reportedExternalId: fallbackId(input),
            observedTransport: input.observedTransport,
            securityModel: 'direct_token',
            authMethod: 'none',
            riskLevel: riskForIngress({
                securityModel: 'direct_token',
                transport: input.observedTransport
            }),
            trustedCa: false
        }
    };
}

export function connectionContext(
    credential: DeviceIngressLookupCredential,
    securityModel: DeviceIngressSecurityModel
): TrustedConnectionContext {
    return {
        organizationId: credential.organizationId,
        identityId: credential.identityId,
        credentialId: credential.id,
        securityModel,
        transport: credential.identityTransport,
        riskLevel: credential.identityRiskLevel,
        orgWide: isOrgWide(credential)
    };
}

function isOrgWide(credential: DeviceIngressLookupCredential): boolean {
    const kind = credential.identityScopeKind;
    return (
        kind !== 'device' &&
        kind !== 'group' &&
        kind !== 'location' &&
        credential.identityExpectedExternalId === null
    );
}

export function rejected(
    input: EvaluateHandshakeInput,
    reasonCode: DeviceIngressRejectionReason
): HandshakeEvaluation {
    return {
        result: 'rejected',
        rejection: {
            reasonCode,
            reportedExternalId: input.reportedExternalId,
            observedTransport: input.observedTransport
        }
    };
}
