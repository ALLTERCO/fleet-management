import {buildDeviceIngressAuditEvent} from '../../utils/deviceConnectionAudit.util';

import type {DeviceIngressAuditKind} from '../../types/deviceIngress/deviceConnectionAudit.types';

export async function logDeviceIngressAudit(input: {
    kind: DeviceIngressAuditKind;
    organizationId: string;
    actor?: string | null;
    subjectId?: string;
    details?: Record<string, unknown>;
    success?: boolean;
}): Promise<void> {
    // Lazy import keeps pure workflow tests independent from runtime metadata.
    const AuditLogger = await import(
        '../../../../audit/public/audit.bridge.js'
    );
    const event = buildDeviceIngressAuditEvent(input);
    await AuditLogger.log({
        eventType: 'device_ingress',
        username: event.actor,
        method: `deviceIngress.${event.kind}`,
        params: {
            subjectId: event.subjectId,
            ...event.details
        },
        success: input.success ?? true,
        organizationId: event.organizationId
    });
}
