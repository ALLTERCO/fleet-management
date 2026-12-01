export interface SealSubject {
    id: string;
    source: 'device' | 'imported';
}

export type SealVerdict = 'ok' | 'bad_mac' | 'unknown_key';
