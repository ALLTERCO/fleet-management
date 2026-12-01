export interface IdentityMismatchAuditInput {
    admittedShellyID: string;
    registeredShellyID: string;
    sourceIp?: string;
}
