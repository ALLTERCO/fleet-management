import type {
    DeviceIngressRiskLevel,
    DeviceIngressSecurityModel,
    DeviceIngressTransport
} from '@contracts/deviceIngress';
import type {DeviceFence} from '../../../public/types/deviceConnection.types';

export interface DeviceSeenPosture {
    transport: DeviceIngressTransport;
    securityModel: DeviceIngressSecurityModel;
    riskLevel: DeviceIngressRiskLevel;
    // Trusted path only — stamps the credential's last_used_at. null otherwise.
    credentialId: string | null;
}

export interface DeviceSeenRow {
    reportedExternalId: string;
    seenAtMs: number;
    // How the device connected; null for a disconnect or a periodic stamp.
    posture: DeviceSeenPosture | null;
    // The connection whose stamp this is, taken when queued.
    fence?: DeviceFence;
}

export interface DeviceSeenBatch {
    p_external: string[];
    p_seen_at: string[];
    p_transport: (DeviceIngressTransport | null)[];
    p_security: (DeviceIngressSecurityModel | null)[];
    p_risk: (DeviceIngressRiskLevel | null)[];
    p_credential: (string | null)[];
    // Per row: the stamping connection. Present only with the fence on.
    fences?: Array<DeviceFence | undefined>;
}

export interface ConnectedDevice {
    shellyID: string;
    presence: string;
}
