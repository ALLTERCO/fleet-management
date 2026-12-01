// Renewal supersedes the old cert last, so any failure rolls back and keeps the old one

import {DevicesEventsFacade} from '@modules/devices/public/facade/devices.events.facade';
import {Injectable} from '@nestjs/common';
import {envInt} from '@platform/config/envReader';
import {
    queryRows,
    withQueryTransaction
} from '@platform/database/PostgresProvider';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {SecretCrypto} from '@platform/shared/secretCrypto';
import {getLogger} from '@platform/shared/services/logging/logger';
import {runBoundedParallel} from '@platform/shared/services/runBoundedParallel';
import {
    type LeaderPollHandle,
    LeaderPollWorker
} from '@platform/shared/workers/leaderPollWorker';

import {CONN_METRIC} from '../../types/deviceConnectionMetrics.types';
import {
    certAad,
    severityFor
} from '../../utils/deviceConnectionExpiryMonitor.util';
import {
    certificateExpiryThresholdCrossed,
    certificateExpiryWarnDays,
    daysUntilCertificateExpiry
} from './expiryPolicy';
import {issueDeviceCert as fmCaIssue, isFmCaAvailable} from './fmCaSigner';
import {parseCertificateChain} from './parser';

import type {
    AutoRenewDeps,
    DeviceTarget,
    ExpiringCert,
    RenewalTxOps
} from '../../types/certificate/deviceConnectionExpiryMonitor.types';

const LEADER_NAME = 'cert-expiry-monitor';

// Opens one multi-statement tx; each write is a single-purpose RenewalTxOps method
async function runRenewalWorkReal<T>(
    fn: (tx: RenewalTxOps) => Promise<T>
): Promise<T> {
    return withQueryTransaction(async (client) => {
        const ops: RenewalTxOps = {
            insertCert: async ({cert, issued, meta, encryptedKey}) => {
                const rows = (await client.query(
                    `INSERT INTO organization.certificates
                         (tenant_id, name, kind, pem, private_key_encrypted,
                          fingerprint_sha256, subject_cn, issuer_cn, sans,
                          key_algo, chain_depth, basic_constraints_ca,
                          not_before, not_after,
                          slot_compat, device_compatible, incompat_reasons,
                          source, created_by)
                     VALUES ($1, $2, 'device', $3, $4,
                             $5, $6, $7, $8,
                             $9, $10, $11,
                             $12, $13,
                             $14, $15, $16,
                             'fm-issued', 'system:expiry-monitor')
                     ON CONFLICT (tenant_id, fingerprint_sha256)
                     DO UPDATE SET name = EXCLUDED.name
                  RETURNING id::text`,
                    [
                        cert.tenant_id,
                        `${cert.name} (renewed)`,
                        issued.pem,
                        encryptedKey,
                        meta.fingerprint_sha256,
                        meta.subject_cn,
                        meta.issuer_cn,
                        meta.sans,
                        meta.key_algo,
                        meta.chain_depth,
                        meta.basic_constraints_ca,
                        meta.not_before,
                        meta.not_after,
                        meta.slot_compat,
                        meta.device_compatible,
                        meta.incompat_reasons
                    ]
                )) as Array<{id: string}>;
                return rows[0].id;
            },
            findTargets: async (oldCertId) => {
                return (await client.query(
                    `SELECT DISTINCT ON (device_id, slot) device_id, slot
                       FROM organization.certificate_pushes
                      WHERE certificate_id = $1
                        AND status = 'applied'
                      ORDER BY device_id, slot, applied_at DESC`,
                    [oldCertId]
                )) as DeviceTarget[];
            },
            insertJob: async ({tenantId, newCertId, targets, oldCertId}) => {
                const rows = (await client.query(
                    `INSERT INTO organization.certificate_jobs
                         (tenant_id, certificate_id, slot, target_summary,
                          status, started_at, created_by)
                     VALUES ($1, $2, $3, $4::jsonb,
                             'queued', now(), 'system:expiry-monitor')
                  RETURNING id::text`,
                    [
                        tenantId,
                        newCertId,
                        targets[0].slot,
                        JSON.stringify({
                            deviceIds: targets.map((t) => t.device_id),
                            renewalOf: oldCertId
                        })
                    ]
                )) as Array<{id: string}>;
                return rows[0].id;
            },
            insertPushes: async ({jobId, tenantId, newCertId, targets}) => {
                const placeholders: string[] = [];
                const args: unknown[] = [jobId, newCertId, tenantId];
                for (let i = 0; i < targets.length; i++) {
                    placeholders.push(
                        `($1, $3, $2, $${4 + 2 * i}, $${5 + 2 * i}, 'queued')`
                    );
                    args.push(targets[i].device_id);
                    args.push(targets[i].slot);
                }
                await client.query(
                    `INSERT INTO organization.certificate_pushes
                         (job_id, tenant_id, certificate_id, device_id, slot, status)
                     VALUES ${placeholders.join(', ')}`,
                    args
                );
            },
            markSuperseded: async (oldCertId, newCertId) => {
                await client.query(
                    `UPDATE organization.certificates
                        SET superseded_by = $1
                      WHERE id = $2`,
                    [newCertId, oldCertId]
                );
            }
        };
        return fn(ops);
    });
}

type RenewalResult =
    | {status: 'skipped'; reason: 'no_fm_ca' | 'no_subject_cn'}
    | {status: 'renewed_no_targets'; newCertId: string}
    | {status: 'renewed'; newCertId: string; queued: number};

/** The certificate expiry monitor, as the app boot starts and stops it and callers renew through it. */
interface CertificateExpiryBackgroundWork {
    start(): Promise<void>;
    stop(): void;
    autoRenewFmIssued(
        cert: ExpiringCert,
        deps?: AutoRenewDeps
    ): Promise<RenewalResult>;
}

/** Warns about expiring certificates and auto-renews fm-issued ones on the leader. */
@Injectable()
export class CertificateExpiryMonitor
    implements CertificateExpiryBackgroundWork
{
    private readonly logger = getLogger('cert-expiry');

    private readonly defaultAutoRenewDeps: AutoRenewDeps = {
        isFmCaAvailable,
        issueDeviceCert: fmCaIssue,
        parseChain: parseCertificateChain,
        encryptKey: (key, opts) =>
            this.secretCrypto.encryptStringSecret(key, opts),
        validityDays: CertificateExpiryMonitor.deviceCertValidityDays,
        runRenewalWork: runRenewalWorkReal,
        log: {
            skipNoFmCa: (certId) => {
                this.logger.warn(
                    'auto-renew skipped for cert %s — FM CA not mounted',
                    certId
                );
            },
            skipNoSubject: (certId) => {
                this.logger.warn(
                    'auto-renew skipped for cert %s — missing subject CN',
                    certId
                );
            },
            renewed: (oldCertId, newCertId, queued) => {
                this.logger.info(
                    'auto-renewed fm-issued cert %s → %s and queued %d push rows',
                    oldCertId,
                    newCertId,
                    queued
                );
            },
            renewedNoTargets: (oldCertId, newCertId) => {
                this.logger.info(
                    'auto-renewed fm-issued cert %s → %s (no active push targets)',
                    oldCertId,
                    newCertId
                );
            }
        }
    };

    private readonly worker: LeaderPollHandle;

    public constructor(
        private readonly leaderPollWorker: LeaderPollWorker,
        private readonly secretCrypto: SecretCrypto,
        private readonly devicesEvents: DevicesEventsFacade,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {
        this.worker = this.leaderPollWorker.createLeaderPollWorker({
            leaderName: LEADER_NAME,
            logger: this.logger,
            pollIntervalMs: CertificateExpiryMonitor.intervalMs,
            tick: () => this.runExpiryTick()
        });
    }

    public start(): Promise<void> {
        return this.worker.start();
    }

    public stop(): void {
        this.worker.stop();
    }

    public async __tickForTests(): Promise<void> {
        await this.worker.tickOnce();
    }

    public async autoRenewFmIssued(
        cert: ExpiringCert,
        deps: AutoRenewDeps = this.defaultAutoRenewDeps
    ): Promise<RenewalResult> {
        if (!deps.isFmCaAvailable()) {
            deps.log.skipNoFmCa(cert.id);
            return {status: 'skipped', reason: 'no_fm_ca'};
        }
        if (!cert.subject_cn) {
            deps.log.skipNoSubject(cert.id);
            return {status: 'skipped', reason: 'no_subject_cn'};
        }

        // Outside the tx; discarded on rollback, insert idempotent via the tenant/fingerprint key
        const issued = await deps.issueDeviceCert({
            shellyId: cert.subject_cn,
            organizationId: cert.tenant_id,
            validityDays: deps.validityDays()
        });
        const meta = deps.parseChain(issued.pem, {
            privateKeyPem: issued.privateKeyPem
        });
        const encryptedKey = deps.encryptKey(issued.privateKeyPem, {
            additionalData: certAad(cert.tenant_id, meta.fingerprint_sha256)
        });

        return deps.runRenewalWork(async (tx) => {
            const newCertId = await tx.insertCert({
                cert,
                issued,
                meta,
                encryptedKey
            });
            const targets = await tx.findTargets(cert.id);
            if (targets.length === 0) {
                await tx.markSuperseded(cert.id, newCertId);
                deps.log.renewedNoTargets(cert.id, newCertId);
                return {status: 'renewed_no_targets', newCertId};
            }
            const jobId = await tx.insertJob({
                tenantId: cert.tenant_id,
                newCertId,
                targets,
                oldCertId: cert.id
            });
            await tx.insertPushes({
                jobId,
                tenantId: cert.tenant_id,
                newCertId,
                targets
            });
            // Supersede last: an earlier failure rolls back and the old cert stays visible next tick
            await tx.markSuperseded(cert.id, newCertId);
            deps.log.renewed(cert.id, newCertId, targets.length);
            return {status: 'renewed', newCertId, queued: targets.length};
        });
    }

    private async runExpiryTick(): Promise<void> {
        const thresholds = certificateExpiryWarnDays();
        if (thresholds.length === 0) return;
        const maxThreshold = thresholds[0];
        const renewWindow = CertificateExpiryMonitor.renewThresholdDays();
        const horizonDays = Math.max(maxThreshold, renewWindow);

        const certs =
            await CertificateExpiryMonitor.selectExpiringCerts(horizonDays);
        const dueRenewals: ExpiringCert[] = [];
        for (const cert of certs) {
            const daysLeft = daysUntilCertificateExpiry(cert.not_after);
            if (daysLeft === null) continue;
            const crossed = certificateExpiryThresholdCrossed(
                daysLeft,
                thresholds
            );
            if (crossed !== null) {
                this.emitWarnNotification(cert, crossed, daysLeft);
            }
            if (cert.source === 'fm-issued' && daysLeft <= renewWindow) {
                dueRenewals.push(cert);
            }
        }
        if (dueRenewals.length === 0) return;
        // One hung renewal must not pin the tick.
        const RENEWAL_TIMEOUT_MS = 60_000;
        await runBoundedParallel({
            tasks: dueRenewals,
            run: (cert) => this.safeAutoRenew(cert),
            concurrency: CertificateExpiryMonitor.renewConcurrency(),
            perTaskTimeoutMs: RENEWAL_TIMEOUT_MS,
            label: 'cert-auto-renew'
        });
    }

    private async safeAutoRenew(cert: ExpiringCert): Promise<void> {
        try {
            await this.autoRenewFmIssued(cert);
        } catch (err) {
            this.observabilityRecorder.incrementCounter(
                CONN_METRIC.certAutoRenewFailures
            );
            this.logger.error('auto-renew failed for cert %s', cert.id, {
                err
            });
        }
    }

    private emitWarnNotification(
        cert: ExpiringCert,
        threshold: number,
        daysLeft: number
    ): void {
        const severity = severityFor(threshold);
        this.devicesEvents.processAndNotifyAll(
            {
                method: 'Certificate.Expiring',
                params: {
                    tenantId: cert.tenant_id,
                    certificateId: cert.id,
                    name: cert.name,
                    fingerprint_sha256: cert.fingerprint_sha256,
                    subject_cn: cert.subject_cn,
                    source: cert.source,
                    threshold,
                    daysLeft,
                    severity
                }
            },
            {organizationId: cert.tenant_id}
        );
        this.logger.warn(
            'cert "%s" (%s) expires in %d day(s) [threshold=%d severity=%s]',
            cert.name,
            cert.fingerprint_sha256,
            daysLeft,
            threshold,
            severity
        );
    }

    private static intervalMs(): number {
        return envInt('FM_CERT_EXPIRY_CRON_INTERVAL_MS', 3_600_000, 60_000);
    }

    private static renewThresholdDays(): number {
        return envInt('FM_CERT_RENEW_THRESHOLD_DAYS', 14, 1);
    }

    private static deviceCertValidityDays(): number {
        return envInt('FM_CERT_DEVICE_VALIDITY_DAYS', 365, 1);
    }

    private static renewConcurrency(): number {
        return envInt('FM_CERT_RENEW_CONCURRENCY', 4, 1);
    }

    private static async selectExpiringCerts(
        maxDays: number
    ): Promise<ExpiringCert[]> {
        return await queryRows<ExpiringCert>(
            `SELECT id::text, tenant_id::text, name, kind, source,
                fingerprint_sha256, subject_cn,
                to_char(not_after, 'YYYY-MM-DD"T"HH24:MI:SSOF') AS not_after
           FROM organization.certificates
          WHERE not_after IS NOT NULL
            AND superseded_by IS NULL
            AND not_after <= now() + ($1 || ' days')::interval`,
            [maxDays]
        );
    }
}
