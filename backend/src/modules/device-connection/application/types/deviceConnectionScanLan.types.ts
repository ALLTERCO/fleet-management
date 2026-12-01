export interface ScanLanHit {
    ip: string;
    shellyId: string;
    model: string;
    gen: 1 | 2 | 3 | 4;
    mac: string;
    alreadyKnown: boolean;
    inWaitingRoom: boolean;
}

export interface MdnsRecord {
    name?: string;
    type?: string;
    data?: unknown;
}
