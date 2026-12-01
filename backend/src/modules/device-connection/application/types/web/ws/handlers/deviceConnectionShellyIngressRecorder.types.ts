import type {IngressAuditBuffer} from '../../../../services/deviceIngress/ingressAuditBuffer';

export interface ShellyIngressRecorderDeps {
    enqueueIngressConnection: IngressAuditBuffer['enqueueIngressConnection'];
    recordRejection: IngressAuditBuffer['enqueueIngressRejection'];
    config: () => ShellyIngressRecorderConfig;
}

export interface ShellyIngressRecorderConfig {
    defaultOrganizationId: string;
    safeDetailBytes: number;
}
