export interface AdmitDeviceInput {
    host: string;
    password?: string;
    organizationId: string;
    actorId: string;
    groupId?: number;
    httpTimeoutMs?: number;
}

export interface AdmitDeviceResult {
    shellyId: string;
    gen: 2 | 3 | 4;
    rebootingMs: number;
    intentRecorded: true;
    expectedConnectionWithinSec: number;
}
