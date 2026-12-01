import type {AuditLogEntry} from '@modules/audit/public/types/audit.types';
import type {IdentityMismatchAuditInput} from '../types/deviceConnectionAdmittedIdentity.types';

// Pure audit-entry builder so the unit test pins the row shape
export function identityMismatchAuditEntry(
    input: IdentityMismatchAuditInput
): AuditLogEntry {
    const entry: AuditLogEntry = {
        eventType: 'device_identity_mismatch',
        shellyId: input.admittedShellyID,
        shellyIds: [input.admittedShellyID, input.registeredShellyID],
        success: false,
        errorMessage: `device admitted as ${input.admittedShellyID} resolved to ${input.registeredShellyID}`
    };
    if (input.sourceIp !== undefined) entry.ipAddress = input.sourceIp;
    return entry;
}
