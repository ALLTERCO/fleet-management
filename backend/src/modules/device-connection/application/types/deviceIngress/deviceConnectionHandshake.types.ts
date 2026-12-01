import type {
    DeviceIngressProfileId,
    DeviceIngressRejectionReason,
    DeviceIngressRiskLevel,
    DeviceIngressScopeKind,
    DeviceIngressSecurityModel,
    DeviceIngressTransport
} from '@contracts/deviceIngress';
import type {WaitingAuthMethod} from '@platform/redis/ports';
import type {
    DeviceIngressIdentity,
    DeviceIngressLookupCredential,
    DeviceIngressTokenLookupCredential
} from './deviceConnectionDeviceIngressRepository.types';
import type {DeviceIngressDeploymentPolicy} from './deviceConnectionTransportPolicy.types';

export interface TrustedConnectionContext {
    organizationId: string;
    identityId: string;
    // null for a grandfathered (credential-less) admit.
    credentialId: string | null;
    securityModel: DeviceIngressSecurityModel;
    transport: DeviceIngressTransport;
    riskLevel: DeviceIngressRiskLevel;
    // The credential names no device, group or location: any id in the org.
    orgWide?: boolean;
}

export interface WaitingRoomCandidate {
    reportedExternalId: string;
    observedTransport: DeviceIngressTransport;
    securityModel: DeviceIngressSecurityModel;
    // What the device presented ('none' if credential-less); differs from securityModel
    authMethod: WaitingAuthMethod;
    riskLevel: DeviceIngressRiskLevel;
    // Layer 2: cert chains to the FM CA — flag for one-click approve.
    trustedCa: boolean;
    // Enrollment-token path only: org comes from the token row, never the device or default
    organizationId?: string | null;
    preferredProfileId?: DeviceIngressProfileId | null;
    waitingRoomRecorded?: boolean;
}

export interface RejectionCandidate {
    reasonCode: DeviceIngressRejectionReason;
    reportedExternalId: string | null;
    observedTransport: DeviceIngressTransport;
}

export type HandshakeEvaluation =
    | {result: 'accepted'; context: TrustedConnectionContext}
    // Already-approved credential-less device: admit via the legacy path (no
    // ingress identity). The gate maps this to record_only.
    | {result: 'known_device'}
    | {result: 'waiting_room'; entry: WaitingRoomCandidate}
    | {result: 'rejected'; rejection: RejectionCandidate};

export interface EvaluateHandshakeInput {
    reportedExternalId: string | null;
    /** Distinct per source (unknown:<ip-hash>) so limits, caps and cooldowns do not collide */
    fallbackExternalId?: string;
    observedTransport: DeviceIngressTransport;
    token: string | null;
    certificateFingerprint: string | null;
    // Leaf PEM of the presented cert — needed to verify the chain for Layer 2.
    certificatePem: string | null;
    waitingRoomEnabled: boolean;
    deploymentPolicy: DeviceIngressDeploymentPolicy;
    safeDetail?: Record<string, unknown>;
    // enforce_new admits approved credential-less devices; enforce_all does not.
    grandfatherKnownDevices: boolean;
}

export interface HandshakeLookupDeps {
    findTokenCredential(input: {
        tokenHash: string;
    }): Promise<DeviceIngressTokenLookupCredential | null>;
    findCertificateCredential(input: {
        fingerprint: string;
    }): Promise<DeviceIngressLookupCredential | null>;
    certificateChainsToFmCa(input: {certificatePem: string}): Promise<boolean>;
    // Leaf subject: CN binds device id, O is owning org, isCa rejects a CA posing as a leaf
    certificateSubject(input: {certificatePem: string}): {
        commonName: string | null;
        organization: string | null;
        isCa: boolean;
    } | null;
    deviceInScope(input: {
        organizationId: string;
        scopeKind: DeviceIngressScopeKind;
        scopeRef: string;
        externalId: string;
    }): Promise<boolean>;
    consumeEnrollmentTokenForWaitingRoom(input: {
        tokenHash: string;
        reportedExternalId: string | null;
        observedTransport: DeviceIngressTransport;
    }): Promise<{
        organizationId: string;
        preferredProfileId: DeviceIngressProfileId | null;
    } | null>;
    // Identity an accept bound to the device that spent this link; null otherwise.
    findEnrollmentBoundIdentity(input: {
        tokenHash: string;
        reportedExternalId: string;
    }): Promise<Pick<
        DeviceIngressIdentity,
        | 'id'
        | 'organizationId'
        | 'status'
        | 'securityModel'
        | 'transport'
        | 'riskLevel'
    > | null>;
    findEnrollmentTokenOrg(input: {
        tokenHash: string;
    }): Promise<{organizationId: string} | null>;
    isPendingInWaitingRoom(input: {
        organizationId: string;
        shellyID: string;
    }): Promise<boolean>;
    // Fast "already approved" hint: the device→org map, confirmed by storedDevice.
    approvedDeviceOrg(reportedExternalId: string): string | undefined;
    // The stored row behind a mapped id; null when retired or deleted.
    storedDevice(reportedExternalId: string): Promise<{
        organizationId: string | null;
        credentialPinned: boolean;
    } | null>;
}
