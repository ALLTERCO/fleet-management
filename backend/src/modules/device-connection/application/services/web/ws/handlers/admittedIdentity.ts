// Claimed src must match the GetDeviceInfo id after admission, else refuse as spoof

import type {AuditLogEntry} from '@modules/audit/public/types/audit.types';

export class IdentityMismatchError extends Error {
    readonly admittedShellyID: string;
    readonly registeredShellyID: string;

    constructor(admittedShellyID: string, registeredShellyID: string) {
        super(
            `device admitted as ${admittedShellyID} resolved to ${registeredShellyID}`
        );
        this.name = 'IdentityMismatchError';
        this.admittedShellyID = admittedShellyID;
        this.registeredShellyID = registeredShellyID;
    }
}

// Pure: returns the mismatch error or null so callers control the refuse flow
export function checkAdmittedIdentity(
    admittedShellyID: string,
    registeredShellyID: string
): IdentityMismatchError | null {
    return admittedShellyID === registeredShellyID
        ? null
        : new IdentityMismatchError(admittedShellyID, registeredShellyID);
}
