export interface RawHit {
    shellyId: string;
    ip: string;
    model: string;
    gen: 1 | 2 | 3 | 4;
    mac: string;
}

export interface CrossReferenceResult {
    known: Set<string>;
    inWaiting: Set<string>;
}
