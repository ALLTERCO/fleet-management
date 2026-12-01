// Device lifecycle rows; reads the device's organization through audit's device-organization port.
import {normalizeActor} from '@contracts/auditActors';

import {getDeviceOrg} from './ports/deviceOrganization.slot';

import type {
    AuditEventType,
    AuditLogEntry
} from '../../public/types/audit.types';

/**
 * One shape for every device lifecycle row. fn_audit_log_query filters on
 * organization_id, so a row without it is invisible to every tenant read.
 */
export function buildDeviceAuditEvent(args: {
    eventType: AuditEventType;
    shellyId: string;
    username?: string;
}): AuditLogEntry {
    return {
        eventType: args.eventType,
        username: normalizeActor(args.username),
        shellyId: args.shellyId,
        shellyIds: [args.shellyId],
        organizationId: getDeviceOrg(args.shellyId)
    };
}
