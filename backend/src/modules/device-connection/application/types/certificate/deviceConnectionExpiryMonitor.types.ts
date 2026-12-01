import type {ParsedCertMeta} from './deviceConnectionParser.types';

export interface ExpiringCert {
    id: string;
    tenant_id: string;
    name: string;
    kind: string;
    source: 'imported' | 'fm-issued';
    fingerprint_sha256: string;
    subject_cn: string | null;
    not_after: string | null;
}

// Auto-renew dependency contract and building blocks

export interface IssuedCert {
    pem: string;
    privateKeyPem: string;
}

interface CertInsertInput {
    cert: ExpiringCert;
    issued: IssuedCert;
    meta: ParsedCertMeta;
    encryptedKey: string;
}

export interface DeviceTarget {
    device_id: string;
    slot: string;
}

interface JobInsertInput {
    tenantId: string;
    newCertId: string;
    targets: DeviceTarget[];
    oldCertId: string;
}

interface PushesInsertInput {
    jobId: string;
    tenantId: string;
    newCertId: string;
    targets: DeviceTarget[];
}

export interface RenewalTxOps {
    insertCert: (input: CertInsertInput) => Promise<string>;
    findTargets: (oldCertId: string) => Promise<DeviceTarget[]>;
    insertJob: (input: JobInsertInput) => Promise<string>;
    insertPushes: (input: PushesInsertInput) => Promise<void>;
    markSuperseded: (oldCertId: string, newCertId: string) => Promise<void>;
}

export interface AutoRenewDeps {
    isFmCaAvailable: () => boolean;
    issueDeviceCert: (input: {
        shellyId: string;
        organizationId: string;
        validityDays: number;
    }) => Promise<IssuedCert>;
    parseChain: (pem: string, opts: {privateKeyPem: string}) => ParsedCertMeta;
    encryptKey: (key: string, opts: {additionalData: string}) => string;
    validityDays: () => number;
    runRenewalWork: <T>(fn: (tx: RenewalTxOps) => Promise<T>) => Promise<T>;
    log: {
        skipNoFmCa: (certId: string) => void;
        skipNoSubject: (certId: string) => void;
        renewed: (oldCertId: string, newCertId: string, queued: number) => void;
        renewedNoTargets: (oldCertId: string, newCertId: string) => void;
    };
}
