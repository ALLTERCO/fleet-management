// Reject what Shelly's TLS can't handle (encrypted keys, Ed25519, PFX); warn on chain root

import {createPrivateKey, createPublicKey, X509Certificate} from 'node:crypto';

import {DomainError} from '@platform/shared/errors/domainError';

import {
    deriveKeyAlgo,
    deriveSlotCompat,
    detectChainIncludesRoot,
    extractCn,
    extractExtendedMeta,
    extractSansSplit,
    isEd25519,
    MAX_CHAIN_DEPTH,
    PEM_CERT_RE,
    PEM_ED25519_KEY_RE,
    PEM_ENCRYPTED_KEY_RE,
    PEM_KEY_RE,
    rejectUnsupportedContainer
} from '../../utils/deviceConnectionParser.util';

import type {CertificateKeyAlgo, CertificateSlot} from '@contracts/certificate';
import type {
    CertificateExtendedMeta,
    ParsedCertMeta
} from '../../types/certificate/deviceConnectionParser.types';
import type {ParseChainOptions} from '../../types/deviceConnectionParser.types';

export function parseCertificateChain(
    pem: string,
    opts: ParseChainOptions = {}
): ParsedCertMeta {
    rejectUnsupportedContainer(pem);
    const blocks = pem.match(PEM_CERT_RE);
    if (!blocks || blocks.length === 0) {
        throw DomainError.invalidParams(
            'pem contains no -----BEGIN CERTIFICATE----- block — accepted containers: PEM (.pem/.crt/.cer). Convert DER via `openssl x509 -in cert.der -inform der -out cert.pem`'
        );
    }
    if (PEM_ENCRYPTED_KEY_RE.test(pem)) {
        throw DomainError.invalidParams(
            'encrypted private keys are not supported — extract to unencrypted PEM first (Shelly TLS KB)'
        );
    }
    // Cap before parsing so CA-marked leaves are bounded too.
    if (blocks.length > MAX_CHAIN_DEPTH) {
        throw DomainError.invalidParams(
            `chain depth ${blocks.length} exceeds maximum ${MAX_CHAIN_DEPTH}`
        );
    }
    const certs = blocks.map((b) => new X509Certificate(b));
    const leaf = certs[0];

    if (isEd25519(leaf)) {
        throw DomainError.invalidParams(
            'Ed25519 keys are not supported by the Shelly TLS stack — re-issue with RSA-2048 or ECDSA P-256/P-384'
        );
    }

    const subjectCn = extractCn(leaf.subject);
    const issuerCn = extractCn(leaf.issuer);
    const selfSigned = leaf.subject === leaf.issuer;
    const keyAlgo = deriveKeyAlgo(leaf);
    if (!keyAlgo) {
        throw DomainError.invalidParams(
            'unsupported key algorithm — accepted: rsa-2048/3072/4096, ecdsa-p256/p384'
        );
    }

    if (opts.privateKeyPem) {
        validatePrivateKeyMatch(opts.privateKeyPem, leaf);
    }

    const isCa = leaf.ca === true;
    const chainIncludesRoot = detectChainIncludesRoot(certs);
    const {slots, reasons} = deriveSlotCompat(leaf, keyAlgo, selfSigned);
    if (chainIncludesRoot) {
        reasons.push(
            'chain includes the root CA — per Shelly KB, presented chain should be leaf + intermediates only'
        );
    }

    const extendedMeta = extractExtendedMeta(leaf, chainIncludesRoot);

    return {
        fingerprint_sha256: leaf.fingerprint256.replace(/:/g, '').toUpperCase(),
        subject_cn: subjectCn,
        issuer_cn: issuerCn,
        sans: extractSansSplit(leaf).combined,
        key_algo: keyAlgo,
        chain_depth: certs.length,
        basic_constraints_ca: isCa,
        not_before: new Date(leaf.validFrom),
        not_after: new Date(leaf.validTo),
        self_signed: selfSigned,
        slot_compat: slots,
        // Chain-includes-root is advisory: a warning that doesn't toggle device_compatible
        device_compatible: reasons.every((r) =>
            r.startsWith('chain includes the root CA')
        ),
        incompat_reasons: reasons,
        metadata: extendedMeta
    };
}

function validatePrivateKeyMatch(
    privateKeyPem: string,
    leaf: X509Certificate
): void {
    if (!PEM_KEY_RE.test(privateKeyPem)) {
        throw DomainError.invalidParams(
            'privateKeyPem must contain a PRIVATE KEY block'
        );
    }
    if (PEM_ENCRYPTED_KEY_RE.test(privateKeyPem)) {
        throw DomainError.invalidParams(
            'encrypted private keys are not supported — extract to unencrypted PEM first'
        );
    }
    if (PEM_ED25519_KEY_RE.test(privateKeyPem)) {
        throw DomainError.invalidParams(
            'Ed25519 private keys are not supported by the Shelly TLS stack — re-issue with RSA-2048 or ECDSA P-256/P-384'
        );
    }
    try {
        const k = createPrivateKey(privateKeyPem);
        const pubFromKey = createPublicKey(k);
        const a = pubFromKey.export({type: 'spki', format: 'der'});
        const b = leaf.publicKey.export({type: 'spki', format: 'der'});
        if (!Buffer.from(a).equals(Buffer.from(b))) {
            throw DomainError.invalidParams(
                'private key does not match certificate public key'
            );
        }
    } catch (err) {
        if (err instanceof DomainError) throw err;
        throw DomainError.invalidParams(
            `private key load failed: ${(err as Error).message}`
        );
    }
}
