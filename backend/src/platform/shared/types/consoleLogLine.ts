/** A server log line and who it is about; tenantId, tenantSafe and deviceId stay off the wire. */
export interface ConsoleLogLine {
    coloredPart: string;
    log: string;
    color: string;
    category?: string;
    tenantId?: string;
    tenantSafe?: boolean;
    deviceId?: string;
}
