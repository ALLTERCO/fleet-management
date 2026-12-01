// FM-CA signer. Issues device leaf certs from FM_LOCAL_CA_DIR (default /app/state/tls).

import {execFile} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {
    existsSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';

import {envInt, envStr} from '@platform/config/envReader';
import {DomainError} from '@platform/shared/errors/domainError';
import {createAsyncLimit} from '@platform/shared/services/asyncLimit';

import {
    assertCsrPemEnvelope,
    assertOpensslSafeName
} from '../../utils/deviceConnectionFmCaSigner.util';

import type {IssuedCert} from '../../types/certificate/deviceConnectionFmCaSigner.types';
import type {
    IssueOptions,
    SignedCsr,
    SignValidatedCsrOptions
} from '../../types/deviceConnectionFmCaSigner.types';

const execFileAsync = promisify(execFile);
const limit = createAsyncLimit(envInt('FM_CERT_ISSUE_CONCURRENCY', 2, 1));

// SIGTERM hung openssl subprocesses instead of holding the limit slot.
const OPENSSL_TIMEOUT_MS = envInt('FM_CERT_OPENSSL_TIMEOUT_MS', 10_000, 1_000);
const OPENSSL_EXEC_OPTIONS = {timeout: OPENSSL_TIMEOUT_MS} as const;

export class FmCaUnavailableError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'FmCaUnavailableError';
    }
}

function caDir(): string {
    return envStr('FM_LOCAL_CA_DIR', '/app/state/tls');
}

function caPaths(): {crt: string; key: string} {
    const dir = caDir();
    return {crt: join(dir, 'ca.crt'), key: join(dir, 'ca.key')};
}

export function isFmCaAvailable(): boolean {
    const {crt, key} = caPaths();
    return existsSync(crt) && existsSync(key);
}

export function readFmCaCertificatePem(): string {
    const {crt} = caPaths();
    if (!existsSync(crt)) {
        throw new FmCaUnavailableError(
            `FM CA certificate not mounted at ${caDir()}`
        );
    }
    return readFileSync(crt, 'utf8');
}

// Reject truncated input before openssl so noise can't read as "chains".
const CERT_PEM_ENVELOPE =
    /-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----/;

// Fail-closed: a missing CA, bad PEM or openssl error is a clean no, never a throw
export function certificateChainsToFmCa(leafPem: string): Promise<boolean> {
    return limit(() => certificateChainsToFmCaImpl(leafPem));
}

async function certificateChainsToFmCaImpl(leafPem: string): Promise<boolean> {
    if (!isFmCaAvailable() || !CERT_PEM_ENVELOPE.test(leafPem)) return false;
    const work = mkdtempSync(join(tmpdir(), 'fm-verify-'));
    try {
        const leafPath = join(work, 'leaf.crt');
        writeFileSync(leafPath, leafPem, 'utf8');
        const {crt: caCrt} = caPaths();
        const {stdout} = await execFileAsync(
            'openssl',
            ['verify', '-purpose', 'sslclient', '-CAfile', caCrt, leafPath],
            OPENSSL_EXEC_OPTIONS
        );
        // Match the exact temp path: openssl echoes the attacker-chosen subject, so /: OK/ forges
        return stdout.trim() === `${leafPath}: OK`;
    } catch {
        return false;
    } finally {
        rmSync(work, {recursive: true, force: true});
    }
}

function defaultValidityDays(): number {
    return envInt('FM_CERT_DEVICE_VALIDITY_DAYS', 365, 1);
}
function maxValidityDays(): number {
    return envInt('FM_CERT_DEVICE_MAX_VALIDITY_DAYS', 3650, 1);
}

export function issueDeviceCert(opts: IssueOptions): Promise<IssuedCert> {
    return limit(() => issueDeviceCertImpl(opts));
}

async function issueDeviceCertImpl(opts: IssueOptions): Promise<IssuedCert> {
    if (!isFmCaAvailable()) {
        throw new FmCaUnavailableError(
            `FM CA not mounted at ${caDir()} — verify the deploy/state/tls volume mount`
        );
    }
    const {shellyId, organizationId} = opts;
    assertOpensslSafeName(shellyId, 'shellyId');
    assertOpensslSafeName(organizationId, 'organizationId');
    const validityDays = opts.validityDays ?? defaultValidityDays();
    const max = maxValidityDays();
    if (validityDays < 1 || validityDays > max) {
        throw DomainError.invalidParams(
            `validityDays out of range (1..${max})`
        );
    }

    const work = mkdtempSync(join(tmpdir(), 'fm-issue-'));
    try {
        const keyPath = join(work, 'leaf.key');
        const csrPath = join(work, 'leaf.csr');
        const certPath = join(work, 'leaf.crt');

        // EC P-256 — Shelly Gen2+ accepts ecdsa-p256.
        await execFileAsync(
            'openssl',
            [
                'ecparam',
                '-name',
                'prime256v1',
                '-genkey',
                '-noout',
                '-out',
                keyPath
            ],
            OPENSSL_EXEC_OPTIONS
        );

        await execFileAsync(
            'openssl',
            [
                'req',
                '-new',
                '-key',
                keyPath,
                '-subj',
                `/CN=${shellyId}/O=${organizationId}`,
                '-out',
                csrPath
            ],
            OPENSSL_EXEC_OPTIONS
        );

        const serial = `0x${randomBytes(8).toString('hex')}`;
        const {crt: caCrt, key: caKey} = caPaths();
        await execFileAsync(
            'openssl',
            [
                'x509',
                '-req',
                '-in',
                csrPath,
                '-CA',
                caCrt,
                '-CAkey',
                caKey,
                '-set_serial',
                serial,
                '-days',
                String(validityDays),
                '-sha256',
                '-out',
                certPath
            ],
            OPENSSL_EXEC_OPTIONS
        );

        // PKCS#8 unencrypted — device tooling rejects SEC1 + encrypted keys.
        const pk8Path = join(work, 'leaf.pk8.pem');
        await execFileAsync(
            'openssl',
            ['pkcs8', '-topk8', '-nocrypt', '-in', keyPath, '-out', pk8Path],
            OPENSSL_EXEC_OPTIONS
        );

        const pem = readFileSync(certPath, 'utf8');
        const privateKeyPem = readFileSync(pk8Path, 'utf8');
        const notBefore = new Date();
        const notAfter = new Date(
            notBefore.getTime() + validityDays * 86_400_000
        );
        return {pem, privateKeyPem, serial, notBefore, notAfter};
    } finally {
        rmSync(work, {recursive: true, force: true});
    }
}

interface SignCsrOptions {
    csrPem: string;
    // FM stamps O=organizationId into the subject, ignoring the CSR; the CA is authoritative
    organizationId: string;
    validityDays?: number;
}

// Operator keeps the private key on the CSR-generating device; FM only sees the public key.
export function signCsr(opts: SignCsrOptions): Promise<SignedCsr> {
    return limit(async () => {
        const {csrPem, subjectCn} = await extractCsrSubjectCnImpl(opts.csrPem);
        return signValidatedCsrImpl({
            csrPem,
            subjectCn,
            organizationId: opts.organizationId,
            validityDays: opts.validityDays
        });
    });
}

// RPC layer needs the CN before authz so it can reject foreign-CN requests without burning FM-CA bytes.
export function extractCsrSubjectCn(csrPem: string): Promise<string> {
    return limit(async () => {
        const result = await extractCsrSubjectCnImpl(csrPem);
        return result.subjectCn;
    });
}

// Skips re-validation so one RPC runs the openssl verify pipeline exactly once — caller MUST have used extractCsrSubjectCn first.
export function signValidatedCsr(
    opts: SignValidatedCsrOptions
): Promise<SignedCsr> {
    return limit(() => signValidatedCsrImpl(opts));
}

async function extractCsrSubjectCnImpl(
    csrPem: string
): Promise<{csrPem: string; subjectCn: string}> {
    assertCsrPemEnvelope(csrPem);
    const work = mkdtempSync(join(tmpdir(), 'fm-csr-subject-'));
    try {
        const csrPath = join(work, 'in.csr');
        writeFileSync(csrPath, csrPem, 'utf8');
        const subjectCn = await validateAndExtractCsrSubject(csrPath);
        assertOpensslSafeName(subjectCn, 'CSR subject CN');
        return {csrPem, subjectCn};
    } finally {
        rmSync(work, {recursive: true, force: true});
    }
}

async function signValidatedCsrImpl(
    opts: SignValidatedCsrOptions
): Promise<SignedCsr> {
    if (!isFmCaAvailable()) {
        throw new FmCaUnavailableError(
            `FM CA not mounted at ${caDir()} — verify the deploy/state/tls volume mount`
        );
    }
    assertOpensslSafeName(opts.subjectCn, 'CSR subject CN');
    assertOpensslSafeName(opts.organizationId, 'organizationId');
    const validityDays = resolveValidityDays(opts.validityDays);

    const work = mkdtempSync(join(tmpdir(), 'fm-sign-csr-'));
    try {
        const csrPath = join(work, 'in.csr');
        writeFileSync(csrPath, opts.csrPem, 'utf8');
        const extPath = writeCsrSignExtensions(work, opts.subjectCn);
        const serial = `0x${randomBytes(8).toString('hex')}`;
        const certPath = await runX509Sign({
            csrPath,
            extPath,
            serial,
            validityDays,
            outDir: work,
            subject: `/CN=${opts.subjectCn}/O=${opts.organizationId}`
        });
        const pem = readFileSync(certPath, 'utf8');
        const notBefore = new Date();
        const notAfter = new Date(
            notBefore.getTime() + validityDays * 86_400_000
        );
        return {pem, serial, notBefore, notAfter, subjectCn: opts.subjectCn};
    } finally {
        rmSync(work, {recursive: true, force: true});
    }
}

function resolveValidityDays(requested: number | undefined): number {
    const days = requested ?? defaultValidityDays();
    const max = maxValidityDays();
    if (days < 1 || days > max) {
        throw DomainError.invalidParams(
            `validityDays out of range (1..${max})`
        );
    }
    return days;
}

// No extfile gives a v1 cert; -purpose sslclient needs clientAuth + digitalSignature
function writeCsrSignExtensions(work: string, subjectCn: string): string {
    const extPath = join(work, 'leaf.ext');
    const body =
        '[v3_req]\n' +
        'extendedKeyUsage = clientAuth\n' +
        'keyUsage = critical, digitalSignature, keyEncipherment\n' +
        'basicConstraints = critical, CA:FALSE\n' +
        `subjectAltName = DNS:${subjectCn}\n`;
    writeFileSync(extPath, body, 'utf8');
    return extPath;
}

interface X509SignArgs {
    csrPath: string;
    extPath: string;
    serial: string;
    validityDays: number;
    outDir: string;
    // FM-controlled DN; overrides the CSR subject so O always binds the org.
    subject: string;
}

async function runX509Sign(args: X509SignArgs): Promise<string> {
    const certPath = join(args.outDir, 'leaf.crt');
    const {crt: caCrt, key: caKey} = caPaths();
    await execFileAsync(
        'openssl',
        [
            'x509',
            '-req',
            '-in',
            args.csrPath,
            '-CA',
            caCrt,
            '-CAkey',
            caKey,
            // -subj, not the newer -set_subject alias, so OpenSSL 3.0.x on CI runners accepts it
            '-subj',
            args.subject,
            '-set_serial',
            args.serial,
            '-days',
            String(args.validityDays),
            '-sha256',
            '-extfile',
            args.extPath,
            '-extensions',
            'v3_req',
            '-out',
            certPath
        ],
        OPENSSL_EXEC_OPTIONS
    );
    return certPath;
}

// openssl validates; node-forge rejects the ECDSA curves Shelly's TLS doc recommends
async function validateAndExtractCsrSubject(csrPath: string): Promise<string> {
    // openssl writes "verify OK" to stdout and per-error notes to stderr.
    let verifyOutput: string;
    try {
        const r = await execFileAsync(
            'openssl',
            ['req', '-in', csrPath, '-noout', '-verify'],
            OPENSSL_EXEC_OPTIONS
        );
        verifyOutput = `${r.stdout}\n${r.stderr}`;
    } catch (err) {
        const stderr =
            (err as {stderr?: string}).stderr ?? (err as Error).message;
        throw DomainError.invalidParams(
            `CSR validation failed: ${stderr.toString().trim()}`
        );
    }
    if (!/verify OK/i.test(verifyOutput)) {
        throw DomainError.invalidParams(
            'CSR signature does not match its public key'
        );
    }

    const {stdout: subjectOut} = await execFileAsync(
        'openssl',
        ['req', '-in', csrPath, '-noout', '-subject', '-nameopt', 'RFC2253'],
        OPENSSL_EXEC_OPTIONS
    );
    // RFC2253: "subject=CN=shellyplus1pm-aabbccddeeff,O=Shelly"
    const m = subjectOut.match(/CN=([^,\n]+)/);
    const cn = m?.[1]?.trim();
    if (!cn) {
        throw DomainError.invalidParams('CSR subject must include a CN');
    }
    return cn;
}
