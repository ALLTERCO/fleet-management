import {X509Certificate} from 'node:crypto';

import {DomainError} from '@platform/shared/errors/domainError';

import type {CertificateKeyAlgo, CertificateSlot} from '@contracts/certificate';
import type {CertificateExtendedMeta} from '../types/certificate/deviceConnectionParser.types';

export const PEM_CERT_RE =
    /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;

export const PEM_KEY_RE =
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]+?-----END [A-Z ]*PRIVATE KEY-----/;

export const PEM_ENCRYPTED_KEY_RE = /-----BEGIN ENCRYPTED PRIVATE KEY-----/;

export const PEM_ED25519_KEY_RE = /-----BEGIN ED25519 PRIVATE KEY-----/i;

// PFX/PKCS#12 is rejected with a clear error so the operator converts via openssl pkcs12
const PFX_MAGIC_HEX = '3082';

// Max certs in an uploaded chain (leaf + intermediates).
export const MAX_CHAIN_DEPTH = 8;

function looksLikePfx(input: string | Buffer): boolean {
    if (typeof input === 'string') {
        if (input.includes('-----BEGIN')) return false;
        const head = input.trim().slice(0, 16);
        // Base64 of a DER-encoded PFX starts with 'MII…' — same bytes.
        return /^MII[A-Za-z0-9+/]/.test(head);
    }
    const head = input.subarray(0, 4).toString('hex');
    return head.startsWith(PFX_MAGIC_HEX);
}

// Slot rules: a CA cert occupies root_ca + server_ca; a leaf occupies client/server cert.
export function deriveSlotCompat(
    cert: X509Certificate,
    keyAlgo: CertificateKeyAlgo,
    selfSigned: boolean
): {slots: CertificateSlot[]; reasons: string[]} {
    const slots: CertificateSlot[] = [];
    const reasons: string[] = [];
    const isCa = cert.ca === true;
    const subjectCn = extractCn(cert.subject);

    if (keyAlgo === 'ecdsa-p521') {
        reasons.push('ecdsa-p521 not supported by Shelly TLS stack');
    }

    if (isCa) {
        slots.push('root_ca', 'server_ca');
    } else {
        if (subjectCn) {
            slots.push('client_cert', 'server_cert');
        } else {
            reasons.push(
                'leaf cert has no subject CN — required for client/server slots'
            );
        }
    }
    if (selfSigned && !isCa) {
        reasons.push('self-signed leaf — devices typically reject');
    }
    return {slots, reasons};
}

export function extractCn(dn: string): string | null {
    return extractDnField(dn, 'CN');
}

// Trust boundary: CN binds device id, O the owning org, isCa never accepted as a leaf
export function extractLeafSubject(pem: string): {
    commonName: string | null;
    organization: string | null;
    isCa: boolean;
} | null {
    try {
        const cert = new X509Certificate(pem);
        return {
            commonName: extractCn(cert.subject),
            organization: extractDnField(cert.subject, 'O'),
            isCa: cert.ca
        };
    } catch {
        return null;
    }
}

function extractDnField(dn: string, field: string): string | null {
    // One component per line; also accept commas (older Node); escaped commas stay in values
    const re = new RegExp(`(?:^|[,\\n])${field}=((?:\\\\,|[^,\\n])+)`);
    const m = dn.match(re);
    return m ? m[1].replace(/\\,/g, ',').trim() : null;
}

export function deriveKeyAlgo(
    cert: X509Certificate
): CertificateKeyAlgo | null {
    // X509Certificate.publicKey is already a KeyObject — using it directly.
    const pub = cert.publicKey;
    const details = pub.asymmetricKeyDetails;
    if (pub.asymmetricKeyType === 'rsa') {
        const bits = details?.modulusLength;
        if (bits === 2048) return 'rsa-2048';
        if (bits === 3072) return 'rsa-3072';
        if (bits === 4096) return 'rsa-4096';
        return null;
    }
    if (pub.asymmetricKeyType === 'ec') {
        const curve = details?.namedCurve;
        if (curve === 'prime256v1' || curve === 'P-256') return 'ecdsa-p256';
        if (curve === 'secp384r1' || curve === 'P-384') return 'ecdsa-p384';
        if (curve === 'secp521r1' || curve === 'P-521') return 'ecdsa-p521';
        return null;
    }
    return null;
}

// Ed25519 is unsupported per Shelly TLS KB; a dedicated error makes the fix actionable
export function isEd25519(cert: X509Certificate): boolean {
    return cert.publicKey.asymmetricKeyType === 'ed25519';
}

export function extractSansSplit(cert: X509Certificate): {
    combined: string[];
    dns: string[];
    ip: string[];
} {
    const raw = cert.subjectAltName;
    if (!raw) return {combined: [], dns: [], ip: []};
    const dns: string[] = [];
    const ip: string[] = [];
    const combined: string[] = [];
    for (const entry of raw.split(',')) {
        const trimmed = entry.trim();
        if (!trimmed) continue;
        combined.push(trimmed.replace(/^DNS:|^IP Address:/, ''));
        if (trimmed.startsWith('DNS:')) {
            dns.push(trimmed.slice(4));
        } else if (trimmed.startsWith('IP Address:')) {
            ip.push(trimmed.slice('IP Address:'.length));
        }
    }
    return {combined, dns, ip};
}

function extractKeyMeta(cert: X509Certificate): {
    bits: number | null;
    curve: string | null;
} {
    const pub = cert.publicKey;
    const details = pub.asymmetricKeyDetails;
    if (pub.asymmetricKeyType === 'rsa') {
        return {bits: details?.modulusLength ?? null, curve: null};
    }
    if (pub.asymmetricKeyType === 'ec') {
        const raw = details?.namedCurve ?? null;
        const friendly =
            raw === 'prime256v1'
                ? 'P-256'
                : raw === 'secp384r1'
                  ? 'P-384'
                  : raw === 'secp521r1'
                    ? 'P-521'
                    : raw;
        return {bits: null, curve: friendly};
    }
    return {bits: null, curve: null};
}

// cert.keyUsage is a documented public field; undefined when absent.
function extractKeyUsage(cert: X509Certificate): string[] {
    return cert.keyUsage ? [...cert.keyUsage] : [];
}

const EKU_LABELS = {
    '1.3.6.1.5.5.7.3.1': 'serverAuth',
    '1.3.6.1.5.5.7.3.2': 'clientAuth',
    '1.3.6.1.5.5.7.3.3': 'codeSigning',
    '1.3.6.1.5.5.7.3.4': 'emailProtection',
    '1.3.6.1.5.5.7.3.8': 'timeStamping',
    '1.3.6.1.5.5.7.3.9': 'OCSPSigning'
} as const;

export function extractExtendedMeta(
    cert: X509Certificate,
    chainIncludesRoot: boolean
): CertificateExtendedMeta {
    const key = extractKeyMeta(cert);
    const sans = extractSansSplit(cert);
    return {
        signature_algorithm:
            cert.signatureAlgorithm ?? cert.signatureAlgorithmOid,
        key_bits: key.bits,
        key_curve: key.curve,
        serial_number: cert.serialNumber,
        subject_o: extractDnField(cert.subject, 'O'),
        subject_ou: extractDnField(cert.subject, 'OU'),
        issuer_o: extractDnField(cert.issuer, 'O'),
        issuer_ou: extractDnField(cert.issuer, 'OU'),
        san_dns: sans.dns,
        san_ip: sans.ip,
        key_usage: extractKeyUsage(cert),
        extended_key_usage: Object.entries(EKU_LABELS)
            .filter(([oid]) => cert.keyUsage?.includes(oid))
            .map(([, label]) => label),
        chain_includes_root: chainIncludesRoot
    };
}

export function detectChainIncludesRoot(certs: X509Certificate[]): boolean {
    // Root = any cert beyond the leaf with subject === issuer and ca === true
    return certs.slice(1).some((c) => c.subject === c.issuer && c.ca === true);
}

export function rejectUnsupportedContainer(pem: string): void {
    if (looksLikePfx(pem)) {
        throw DomainError.invalidParams(
            'PKCS#12/PFX uploads are not supported — extract to PEM via `openssl pkcs12 -in bundle.p12 -nodes -out cert.pem` and upload that'
        );
    }
    if (PEM_ED25519_KEY_RE.test(pem)) {
        throw DomainError.invalidParams(
            'Ed25519 private keys are not supported by the Shelly TLS stack — re-issue with RSA-2048 or ECDSA P-256/P-384'
        );
    }
}
