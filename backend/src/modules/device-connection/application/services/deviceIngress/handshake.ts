import {
    certificateCnBindsDevice,
    connectionContext,
    credentialRejectionReason,
    enrollmentWaitingRoom,
    fallbackId,
    identityRejectionReason,
    rejected,
    unknownCredentialEvaluation
} from '../../utils/deviceConnectionHandshake.util';
import {transportRejectionReason} from '../../utils/deviceConnectionTransportPolicy.util';
import {riskForIngress} from '../../utils/deviceIngress/riskPolicy';
import {hashIngressToken} from './tokenHash';

import type {
    DeviceIngressProfileId,
    DeviceIngressRejectionReason,
    DeviceIngressSecurityModel
} from '@contracts/deviceIngress';
import type {DeviceIngressLookupCredential} from '../../types/deviceIngress/deviceConnectionDeviceIngressRepository.types';
import type {
    EvaluateHandshakeInput,
    HandshakeEvaluation,
    HandshakeLookupDeps,
    TrustedConnectionContext
} from '../../types/deviceIngress/deviceConnectionHandshake.types';

export async function evaluateHandshake(
    input: EvaluateHandshakeInput,
    deps: HandshakeLookupDeps
): Promise<HandshakeEvaluation> {
    if (input.token) return evaluateTokenHandshake(input, deps);
    if (input.certificateFingerprint) {
        return evaluateCertificateHandshake(input, deps);
    }
    if (input.grandfatherKnownDevices) {
        const grandfathered = await grandfatherEvaluation(input, deps);
        if (grandfathered) return grandfathered;
    }
    return unknownCredentialEvaluation(input);
}

// Credential-less approved device admits by reported id if org matches (record_only)
async function grandfatherEvaluation(
    input: EvaluateHandshakeInput,
    deps: HandshakeLookupDeps
): Promise<HandshakeEvaluation | null> {
    const reported = input.reportedExternalId?.trim();
    if (!reported) return null;
    const mappedOrg = deps.approvedDeviceOrg(reported);
    if (!mappedOrg) return null;
    // The map may be stale; only a stored row of the same org confirms approval.
    const stored = await deps.storedDevice(reported);
    if (stored?.organizationId !== mappedOrg) return null;
    // A device that proved itself with a credential must not fall back to the weaker path
    if (stored.credentialPinned) return null;
    const transport = input.observedTransport;
    const reason = transportRejectionReason({
        securityModel: 'direct_token',
        expectedTransport: transport,
        observedTransport: transport,
        riskLevel: riskForIngress({securityModel: 'direct_token', transport}),
        deploymentPolicy: input.deploymentPolicy
    });
    if (reason) return rejected(input, reason);
    return {result: 'known_device'};
}

async function evaluateTokenHandshake(
    input: EvaluateHandshakeInput,
    deps: HandshakeLookupDeps
): Promise<HandshakeEvaluation> {
    const credential = await deps.findTokenCredential({
        tokenHash: hashIngressToken(input.token ?? '')
    });
    if (!credential) return evaluateEnrollmentHandshake(input, deps);
    const reason = credentialRejectionReason(credential, 'token');
    if (reason) return rejected(input, reason);
    return acceptIfInScope(input, credential, 'direct_token', deps);
}

// Enrollment token consumed atomically; device waits in token's org, never auto-trusted
async function evaluateEnrollmentHandshake(
    input: EvaluateHandshakeInput,
    deps: HandshakeLookupDeps
): Promise<HandshakeEvaluation> {
    if (!input.waitingRoomEnabled) return rejected(input, 'device_not_bound');
    const tokenHash = hashIngressToken(input.token ?? '');
    const readmit = await reentryToWaitingRoom(input, tokenHash, deps);
    if (readmit) return readmit;
    // Before consume: an accepted device must not spend another use per restart
    const bound = await enrollmentBoundAdmission(input, tokenHash, deps);
    if (bound) return bound;
    const token = await deps.consumeEnrollmentTokenForWaitingRoom({
        tokenHash,
        reportedExternalId: input.reportedExternalId?.trim() || null,
        observedTransport: input.observedTransport
    });
    if (!token) return rejected(input, 'token_revoked');
    return enrollmentWaitingRoom(
        input,
        token.organizationId,
        token.preferredProfileId
    );
}

// Single-use token already spent on first connect.
async function reentryToWaitingRoom(
    input: EvaluateHandshakeInput,
    tokenHash: string,
    deps: HandshakeLookupDeps
): Promise<HandshakeEvaluation | null> {
    const shellyID = input.reportedExternalId;
    if (!shellyID) return null;
    const peeked = await deps.findEnrollmentTokenOrg({tokenHash});
    if (!peeked) return null;
    const pending = await deps.isPendingInWaitingRoom({
        organizationId: peeked.organizationId,
        shellyID
    });
    if (!pending) return null;
    return enrollmentWaitingRoom(input, peeked.organizationId, null);
}

// A spent link re-admits only the device that spent it, once an accept bound
// an identity to that device; the identity's status and transport still rule.
async function enrollmentBoundAdmission(
    input: EvaluateHandshakeInput,
    tokenHash: string,
    deps: HandshakeLookupDeps
): Promise<HandshakeEvaluation | null> {
    const reported = input.reportedExternalId?.trim();
    if (!reported) return null;
    const identity = await deps.findEnrollmentBoundIdentity({
        tokenHash,
        reportedExternalId: reported
    });
    if (!identity) return null;
    const identityReason = identityRejectionReason(identity.status);
    if (identityReason) return rejected(input, identityReason);
    const reason = transportRejectionReason({
        securityModel: identity.securityModel,
        expectedTransport: identity.transport,
        observedTransport: input.observedTransport,
        riskLevel: identity.riskLevel,
        deploymentPolicy: input.deploymentPolicy
    });
    if (reason) return rejected(input, reason);
    return {
        result: 'accepted',
        context: {
            organizationId: identity.organizationId,
            identityId: identity.id,
            credentialId: null,
            securityModel: identity.securityModel,
            transport: identity.transport,
            riskLevel: identity.riskLevel
        }
    };
}

async function evaluateCertificateHandshake(
    input: EvaluateHandshakeInput,
    deps: HandshakeLookupDeps
): Promise<HandshakeEvaluation> {
    const credential = await deps.findCertificateCredential({
        fingerprint: input.certificateFingerprint ?? ''
    });
    if (!credential) return trustedCaEvaluation(input, deps);
    const reason = credentialRejectionReason(credential, 'certificate');
    if (reason) return rejected(input, reason);
    return acceptIfInScope(input, credential, 'certificate', deps);
}

// Device must fall in the credential's scope so a shared credential can't be replayed
async function acceptIfInScope(
    input: EvaluateHandshakeInput,
    credential: DeviceIngressLookupCredential,
    securityModel: DeviceIngressSecurityModel,
    deps: HandshakeLookupDeps
): Promise<HandshakeEvaluation> {
    if (!(await deviceInIdentityScope(input, credential, deps))) {
        return rejected(input, 'device_id_mismatch');
    }
    return accepted(input, credential, securityModel);
}

async function deviceInIdentityScope(
    input: EvaluateHandshakeInput,
    credential: DeviceIngressLookupCredential,
    deps: HandshakeLookupDeps
): Promise<boolean> {
    const src = input.reportedExternalId;
    const kind = credential.identityScopeKind;
    const expected = credential.identityExpectedExternalId;
    // Device pin: scope 'device', or only expected_external_id set with no scope kind
    if (kind === 'device' || (kind === null && expected !== null)) {
        return src !== null && src === expected;
    }
    if (kind === 'group' || kind === 'location') {
        if (src === null || !credential.identityScopeRef) return false;
        return deps.deviceInScope({
            organizationId: credential.organizationId,
            scopeKind: kind,
            scopeRef: credential.identityScopeRef,
            externalId: src
        });
    }
    // No scope and no expected id → org-wide: any device in the org.
    return true;
}

// Unknown cert chaining to the FM CA goes to the waiting room for one-click approve
async function trustedCaEvaluation(
    input: EvaluateHandshakeInput,
    deps: HandshakeLookupDeps
): Promise<HandshakeEvaluation> {
    if (!input.certificatePem || !input.waitingRoomEnabled) {
        return rejected(input, 'certificate_revoked');
    }
    const chains = await deps.certificateChainsToFmCa({
        certificatePem: input.certificatePem
    });
    if (!chains) return rejected(input, 'certificate_revoked');
    const subject = deps.certificateSubject({
        certificatePem: input.certificatePem
    });
    // Defense in depth: a CA cert is never a device leaf; FM stamps CA:FALSE
    if (subject?.isCa) return rejected(input, 'device_not_bound');
    // FM-CA CN binds the device id; a mismatch is a sibling cert — fail closed.
    if (!certificateCnBindsDevice(subject, input.reportedExternalId)) {
        return rejected(input, 'device_id_mismatch');
    }
    // FM always stamps O; a chaining cert without one can't be tenant-resolved.
    const organizationId = subject?.organization ?? null;
    if (!organizationId) return rejected(input, 'device_not_bound');
    return {
        result: 'waiting_room',
        entry: {
            reportedExternalId: fallbackId(input),
            observedTransport: input.observedTransport,
            securityModel: 'certificate',
            authMethod: 'certificate',
            riskLevel: 'strong',
            trustedCa: true,
            organizationId
        }
    };
}

function accepted(
    input: EvaluateHandshakeInput,
    credential: DeviceIngressLookupCredential,
    securityModel: DeviceIngressSecurityModel
): HandshakeEvaluation {
    const reason = transportRejectionReason({
        securityModel: credential.identitySecurityModel,
        expectedTransport: credential.identityTransport,
        observedTransport: input.observedTransport,
        riskLevel: credential.identityRiskLevel,
        deploymentPolicy: input.deploymentPolicy
    });
    if (reason) return rejected(input, reason);
    return {
        result: 'accepted',
        context: connectionContext(credential, securityModel)
    };
}
