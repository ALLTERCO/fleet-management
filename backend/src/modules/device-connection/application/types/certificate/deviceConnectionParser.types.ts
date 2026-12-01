import type {CertificateKeyAlgo, CertificateSlot} from '@contracts/certificate';

export interface CertificateExtendedMeta {
    // Algorithm name from the signature OID; lets the UI warn about e.g. SHA-1 certs
    signature_algorithm: string | null;
    // RSA modulus length OR EC curve name ('P-256', 'P-384'…).
    key_bits: number | null;
    key_curve: string | null;
    serial_number: string;
    subject_o: string | null;
    subject_ou: string | null;
    issuer_o: string | null;
    issuer_ou: string | null;
    san_dns: string[];
    san_ip: string[];
    key_usage: string[];
    extended_key_usage: string[];
    // True if upload included a root CA (chain should be leaf + intermediates); advisory only
    chain_includes_root: boolean;
}

export interface ParsedCertMeta {
    fingerprint_sha256: string;
    subject_cn: string | null;
    issuer_cn: string | null;
    sans: string[];
    key_algo: CertificateKeyAlgo;
    chain_depth: number;
    basic_constraints_ca: boolean;
    not_before: Date;
    not_after: Date;
    self_signed: boolean;
    slot_compat: CertificateSlot[];
    device_compatible: boolean;
    incompat_reasons: string[];
    metadata: CertificateExtendedMeta;
}
