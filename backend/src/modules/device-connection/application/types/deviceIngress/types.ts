import type {
    DeviceIngressProfileId,
    DeviceIngressRejectionReason,
    DeviceIngressRiskLevel,
    DeviceIngressSecurityModel,
    DeviceIngressTransport
} from '@contracts/deviceIngress';

export interface TrustedConnectionContext {
    organizationId: string;
    identityId: string;
    credentialId: string;
    securityModel: DeviceIngressSecurityModel;
    transport: DeviceIngressTransport;
    riskLevel: DeviceIngressRiskLevel;
}

export interface WaitingRoomCandidate {
    organizationId: string;
    reportedExternalId: string;
    observedTransport: DeviceIngressTransport;
    securityModel: DeviceIngressSecurityModel;
    riskLevel: DeviceIngressRiskLevel;
    profileId?: DeviceIngressProfileId;
    safeDetail: Record<string, unknown>;
}

export interface RejectionCandidate {
    organizationId: string;
    reasonCode: DeviceIngressRejectionReason;
    reportedExternalId?: string | null;
    observedTransport?: DeviceIngressTransport | null;
    identityId?: string | null;
    credentialId?: string | null;
    waitingRoomId?: string | null;
    safeDetail: Record<string, unknown>;
}
