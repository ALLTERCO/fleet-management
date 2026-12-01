import type {DeviceIngressAuditKind} from './deviceIngress/deviceConnectionAudit.types';

export interface DeviceIngressAuditEvent {
    kind: DeviceIngressAuditKind;
    organizationId: string;
    actor: string;
    subjectId?: string;
    details: Record<string, unknown>;
}
