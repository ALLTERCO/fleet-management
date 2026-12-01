import type {
    DeviceIngressRiskLevel,
    DeviceIngressSecurityModel,
    DeviceIngressTransport
} from '@contracts/deviceIngress';
import type {DeviceIngressDeploymentPolicy} from './deviceIngress/deviceConnectionTransportPolicy.types';

export interface TransportPolicyInput {
    securityModel: DeviceIngressSecurityModel;
    expectedTransport: DeviceIngressTransport;
    observedTransport: DeviceIngressTransport;
    riskLevel: DeviceIngressRiskLevel;
    deploymentPolicy: DeviceIngressDeploymentPolicy;
}

export type TransportViolation =
    | 'certificate_on_plain_ws'
    | 'plain_ws_requires_legacy'
    | 'legacy_ws_disabled'
    | 'wrong_transport';
