import type {DeviceIngressAuditEvent} from '../types/deviceConnectionAudit.types';
import type {DeviceIngressAuditKind} from '../types/deviceIngress/deviceConnectionAudit.types';

export function buildDeviceIngressAuditEvent(input: {
    kind: DeviceIngressAuditKind;
    organizationId: string;
    actor?: string | null;
    subjectId?: string;
    details?: Record<string, unknown>;
}): DeviceIngressAuditEvent {
    return {
        kind: input.kind,
        organizationId: input.organizationId,
        actor: input.actor ?? 'unknown',
        subjectId: input.subjectId,
        details: input.details ?? {}
    };
}
