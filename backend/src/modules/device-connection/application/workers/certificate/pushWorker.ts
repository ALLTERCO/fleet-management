// Per-(device, slot) lock, chunked Put*, data:null rollback; resumes stale in_progress

import {DevicesEventsFacade} from '@modules/devices/public/facade/devices.events.facade';
import {DevicesRegistryFacade} from '@modules/devices/public/facade/devices.registry.facade';
import {DevicesReportReadFacade} from '@modules/devices/public/facade/devices.reportRead.facade';
import {OrganizationFirmwareJobsFacade} from '@modules/organization/public/facade/organization.firmwareJobs.facade';
import {OrganizationJobsFacade} from '@modules/organization/public/facade/organization.jobs.facade';
import {Injectable} from '@nestjs/common';
import {envInt} from '@platform/config/envReader';
import {tuning} from '@platform/config/tuning';
import {queryRows} from '@platform/database/PostgresProvider';
import {SecretCrypto} from '@platform/shared/secretCrypto';
import {getLogger} from '@platform/shared/services/logging/logger';
import {runBoundedParallel} from '@platform/shared/services/runBoundedParallel';
import {formatError} from '@platform/shared/utils/formatError';
import {
    type LeaderPollHandle,
    LeaderPollWorker
} from '@platform/shared/workers/leaderPollWorker';

import {
    emitJobUpdated,
    emitPushRow
} from '../../services/certificate/pushEvents';
import {SlotLock} from '../../services/certificate/slotLock';
import {
    chunkPemForUpload,
    fwAtLeast,
    parseFwId,
    SLOT_REGISTRY
} from '../../utils/certificate/slotMap';

import type {
    CertificateJobResponse,
    CertificateSlot
} from '@contracts/certificate';
import type {OperationJobSnapshot} from '@contracts/job';
import type {JobAuthority} from '@modules/organization/public/types/organization.types';

const LEADER_NAME = 'cert-push-worker';

interface QueuedRow {
    id: number;
    job_id: string;
    certificate_id: string;
    tenant_id: string;
    logical_device_id: number;
    device_id: string;
    slot: CertificateSlot;
    pem: string | null;
    private_key_encrypted: string | null;
    fingerprint_sha256: string | null;
    authority: JobAuthority;
    execution_id: string;
}

/** The certificate push worker, as the app boot starts and stops it. */
interface CertificatePushBackgroundWork {
    start(): Promise<void>;
    stop(): void;
}

/** Drains queued certificate pushes on the leader and reclaims stale in-flight rows. */
@Injectable()
export class CertificatePushWorker implements CertificatePushBackgroundWork {
    // One stuck row must not pin the batch.
    private static readonly ROW_TIMEOUT_MS = envInt(
        'FM_CERT_PUSH_ROW_TIMEOUT_MS',
        120_000,
        1_000
    );

    private readonly logger = getLogger('cert-push');

    private readonly worker: LeaderPollHandle;

    constructor(
        private readonly slotLock: SlotLock,
        private readonly leaderPollWorker: LeaderPollWorker,
        private readonly secretCrypto: SecretCrypto,
        private readonly devicesRegistry: DevicesRegistryFacade,
        private readonly devicesEvents: DevicesEventsFacade,
        private readonly devicesRead: DevicesReportReadFacade,
        private readonly jobs: OrganizationJobsFacade,
        private readonly firmwareJobs: OrganizationFirmwareJobsFacade
    ) {
        this.worker = this.leaderPollWorker.createLeaderPollWorker({
            leaderName: LEADER_NAME,
            logger: this.logger,
            pollIntervalMs: () => this.pollIntervalMs(),
            tick: () => this.runQueued(),
            reclaim: {
                run: () => this.reclaimStaleInFlight(),
                intervalMs: tuning.delivery.pushReclaimIntervalMs
            }
        });
    }

    public start(): Promise<void> {
        return this.worker.start();
    }

    public stop(): void {
        this.worker.stop();
    }

    public async __claimQueuedForTests(limit: number): Promise<QueuedRow[]> {
        return this.selectQueued(limit);
    }

    // Test hook: allow tests to drive the worker manually.
    public async __tickForTests(): Promise<void> {
        await this.worker.tickOnce();
    }

    private async reclaimStaleInFlight(): Promise<void> {
        const stale = await queryRows<{id: string}>(
            `UPDATE organization.certificate_pushes
            SET outcome_state = CASE WHEN dispatch_state='dispatched' THEN 'unknown' ELSE 'stopped' END,
                last_error = CASE WHEN dispatch_state='dispatched'
                    THEN 'fm_restart_after_certificate_dispatch'
                    ELSE 'fm_restart_before_certificate_dispatch' END
          WHERE status='in_progress'
            AND (picked_up_at IS NULL OR picked_up_at < now() - ($1 || ' ms')::interval)
      RETURNING id::text`,
            [this.pushTimeoutMs()]
        );
        if (stale.length > 0) {
            this.logger.warn(
                'Reclaimed %d in_progress cert push rows from a previous FM run',
                stale.length
            );
        }
    }

    private async runQueued(): Promise<void> {
        const rows = await this.selectQueued(this.concurrency());
        if (rows.length === 0) return;
        await runBoundedParallel({
            tasks: rows,
            run: (r) => this.processRow(r),
            concurrency: this.concurrency(),
            perTaskTimeoutMs: CertificatePushWorker.ROW_TIMEOUT_MS,
            label: 'certificate-push'
        });
    }

    private async processRow(row: QueuedRow): Promise<void> {
        let release: (() => void) | null = null;
        let dispatched = false;
        try {
            await this.firmwareJobs.markJobRunning({
                kind: 'certificate',
                tenantId: row.tenant_id,
                jobId: row.job_id
            });
            release = await this.slotLock.acquire(
                row.device_id,
                row.slot,
                this.lockTimeoutMs()
            );
            await this.assertDeviceStillBelongsToTenant(row);
            const pem = this.payloadForSlot(row);
            if (
                !(await this.firmwareJobs.jobAuthorityAllowsDispatch(
                    row.authority,
                    row.tenant_id,
                    row.device_id
                ))
            ) {
                await this.firmwareJobs.stopUnitBeforeDispatch({
                    kind: 'certificate',
                    id: row.id,
                    executionId: row.execution_id,
                    reason: 'job_authority_no_longer_allows_dispatch'
                });
                return;
            }
            if (
                !(await this.firmwareJobs.prepareUnitDispatch({
                    kind: 'certificate',
                    id: row.id,
                    executionId: row.execution_id
                }))
            ) {
                return;
            }
            dispatched = true;
            const {requiresReboot} = await this.pushChunkedToDevice(row, pem);
            const updated = await this.jobs.markCertificateUnit({
                id: row.id,
                status: 'applied',
                lastError: null,
                requiresReboot,
                executionId: row.execution_id
            });
            if (!updated) return;
            this.emitRow(row, updated);
            if (requiresReboot) await this.rebootDevice(row);
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            const updated = await this.jobs.markCertificateUnit({
                id: row.id,
                status: 'failed',
                lastError: msg,
                requiresReboot: false,
                executionId: row.execution_id
            });
            if (!updated) return;
            if (dispatched) await this.rollbackSlotSafely(row);
            this.emitRow(row, updated);
        } finally {
            if (release) release();
            await this.maybeFinalizeJob(row.job_id, row.tenant_id).catch(
                (err) =>
                    this.logger.warn(
                        'finalize cert job %s failed: %s',
                        row.job_id,
                        String(err)
                    )
            );
        }
    }

    private async rollbackSlot(row: QueuedRow): Promise<void> {
        const device = this.devicesRegistry.getDevice(row.device_id);
        if (!device) return;
        try {
            const cfg = SLOT_REGISTRY[row.slot];
            await device.sendRPC(cfg.rpcMethod, {data: null, append: false});
        } catch (err) {
            this.logger.warn(
                'rollback (data:null) failed for device=%s slot=%s err=%s',
                row.device_id,
                row.slot,
                err
            );
        }
    }

    private async rebootDevice(row: QueuedRow): Promise<void> {
        const device = this.devicesRegistry.getDevice(row.device_id);
        if (!device) return;
        try {
            await device.sendRPC('Shelly.Reboot', {});
        } catch (err) {
            this.logger.warn(
                'reboot after cert push failed for device=%s err=%s',
                row.device_id,
                err
            );
        }
    }

    private async rollbackSlotSafely(row: QueuedRow): Promise<void> {
        try {
            await this.rollbackSlot(row);
        } catch (error) {
            this.logger.warn(
                'certificate rollback failed job=%s device=%s slot=%s',
                row.job_id,
                row.device_id,
                row.slot,
                {err: error}
            );
        }
    }

    // Same AAD shape as CertificateComponent — bound to (tenant, fingerprint).
    private privateKeyAad(tenantId: string, fingerprint: string): string {
        return `certificates:tenant:${tenantId}:fp:${fingerprint}`;
    }

    private pollIntervalMs(): number {
        return envInt('FM_CERT_PUSH_POLL_INTERVAL_MS', 1_000, 100);
    }

    private concurrency(): number {
        return envInt('FM_CERT_PUSH_CONCURRENCY', 8, 1);
    }

    private lockTimeoutMs(): number {
        return envInt('FM_CERT_PUSH_LOCK_TIMEOUT_MS', 30_000, 1_000);
    }

    private pushTimeoutMs(): number {
        return envInt('FM_CERT_PUSH_TIMEOUT_MS', 30_000, 1_000);
    }

    private async selectQueued(limit: number): Promise<QueuedRow[]> {
        return await queryRows<QueuedRow>(
            `WITH job_service AS MATERIALIZED (
                 SELECT job_id, MAX(picked_up_at) AS last_picked
                   FROM organization.certificate_pushes
                  GROUP BY job_id
             ), ranked AS MATERIALIZED (
                 SELECT push.id,
                        push.job_id,
                        push.logical_device_id,
                        ROW_NUMBER() OVER (
                            PARTITION BY push.job_id ORDER BY push.id
                        ) AS job_rank,
                        service.last_picked AS job_last_picked
                  FROM organization.certificate_pushes push
                   JOIN organization.certificate_jobs job ON job.id = push.job_id
                   JOIN job_service service ON service.job_id = push.job_id
                  WHERE push.status='queued'
                    AND job.control_state='active'
                    AND push.outcome_state='active'
                    AND push.dispatch_state='queued'
                    AND push.logical_device_id IS NOT NULL
             ), candidates AS MATERIALIZED (
                 SELECT id, logical_device_id
                   FROM ranked
                  ORDER BY job_rank,
                           job_last_picked ASC NULLS FIRST,
                           job_id,
                           id
                  LIMIT $1
             ), bound AS MATERIALIZED (
                 SELECT candidates.id,
                        candidates.logical_device_id,
                        device.external_id
                   FROM candidates
                   JOIN device.list device
                     ON device.id = candidates.logical_device_id
                   JOIN organization.certificate_pushes push
                     ON push.id = candidates.id
                    AND device.organization_id = push.tenant_id
                  ORDER BY candidates.logical_device_id, candidates.id
                  FOR UPDATE OF device
             ), locked AS MATERIALIZED (
                 SELECT bound.*,
                        pg_advisory_xact_lock(
                            ${this.jobs.logicalDeviceLockNamespace},
                            bound.logical_device_id
                        ) AS identity_lock
                   FROM bound
                  ORDER BY bound.logical_device_id, bound.id
             ), claimable AS MATERIALIZED (
                 SELECT push.id,
                        locked.logical_device_id,
                        locked.external_id
                   FROM locked
                   JOIN organization.certificate_pushes push
                     ON push.id = locked.id
                   JOIN organization.certificate_jobs job
                     ON job.id = push.job_id
                  WHERE push.status='queued'
                    AND push.outcome_state='active'
                    AND push.dispatch_state='queued'
                    AND job.control_state='active'
                  FOR UPDATE OF push, job SKIP LOCKED
             ), claimed AS (
                 UPDATE organization.certificate_pushes push
                    SET status='in_progress',
                        picked_up_at=now(),
                        execution_id=gen_random_uuid(),
                        dispatch_state='claimed'
                   FROM claimable
                  WHERE push.id = claimable.id
              RETURNING push.id,
                        push.job_id,
                        push.certificate_id,
                        push.tenant_id,
                        push.slot,
                        push.execution_id,
                        claimable.logical_device_id,
                        claimable.external_id
             )
             SELECT claimed.id,
                    claimed.job_id::text,
                    claimed.certificate_id::text,
                    claimed.tenant_id::text,
                    claimed.logical_device_id,
                    claimed.external_id AS device_id,
                    claimed.slot,
                    claimed.execution_id::text,
                    job.authority,
                    certificate.pem,
                    certificate.private_key_encrypted,
                    certificate.fingerprint_sha256
               FROM claimed
               JOIN organization.certificates certificate
                 ON certificate.id = claimed.certificate_id
               JOIN organization.certificate_jobs job ON job.id = claimed.job_id
              ORDER BY claimed.id`,
            [limit]
        );
    }

    private payloadForSlot(row: QueuedRow): string {
        const isKeySlot =
            row.slot === 'client_key' || row.slot === 'server_key';
        if (isKeySlot) {
            if (!row.private_key_encrypted) {
                throw new Error(
                    `slot ${row.slot} requires a stored private key but cert has none`
                );
            }
            const aad = row.fingerprint_sha256
                ? this.privateKeyAad(row.tenant_id, row.fingerprint_sha256)
                : undefined;
            return this.secretCrypto.decryptStringSecret(
                row.private_key_encrypted,
                {
                    additionalData: aad
                }
            );
        }
        if (!row.pem) {
            throw new Error(`cert ${row.certificate_id} has no pem body`);
        }
        return row.pem;
    }

    // row.tenant_id is the enqueuing org (immutable per the C2-2 invariant test).
    private async assertDeviceStillBelongsToTenant(
        row: QueuedRow
    ): Promise<void> {
        const rows = (await queryRows(
            `SELECT 1
               FROM device.list d
              WHERE organization_id = $1
                AND external_id = $2
                AND ${this.devicesRead.notDeletedSql('d')}
              LIMIT 1`,
            [row.tenant_id, row.device_id]
        )) as unknown[];
        if (rows.length === 0) {
            throw new Error('device no longer belongs to queued tenant');
        }
    }

    private async pushChunkedToDevice(
        row: QueuedRow,
        pem: string
    ): Promise<{requiresReboot: boolean}> {
        const device = this.devicesRegistry.getDevice(row.device_id);
        if (!device) {
            throw new Error(`device ${row.device_id} is not connected`);
        }
        const cfg = SLOT_REGISTRY[row.slot];
        if (cfg.minFirmware) {
            const fw = parseFwId(device.info?.fw_id);
            if (!fwAtLeast(fw, cfg.minFirmware)) {
                const need = cfg.minFirmware.join('.');
                throw new Error(
                    `device firmware too old for slot ${row.slot} (need >= ${need})`
                );
            }
        }
        const chunks = chunkPemForUpload(pem);
        let requiresReboot = false;
        for (let i = 0; i < chunks.length; i++) {
            const isLast = i === chunks.length - 1;
            const resp = (await device.sendRPC(cfg.rpcMethod, {
                data: chunks[i],
                append: !isLast
            })) as {len?: number; requires_reboot?: boolean} | undefined;
            if (resp?.requires_reboot === true) requiresReboot = true;
        }
        return {requiresReboot: requiresReboot || cfg.requiresReboot};
    }

    private emitRow(
        row: QueuedRow,
        updated: Parameters<typeof emitPushRow>[1]
    ): void {
        emitPushRow(row.job_id, updated, row.tenant_id, this.devicesEvents);
    }

    private async maybeFinalizeJob(
        jobId: string,
        tenantId: string
    ): Promise<void> {
        const counts = await queryRows<{
            pending: string;
            failed: string;
            applied: string;
        }>(
            `SELECT
                 COUNT(*) FILTER (WHERE outcome_state='active' AND status IN ('queued', 'in_progress')) AS pending,
                 COUNT(*) FILTER (
                     WHERE status='failed' OR outcome_state IN ('stopped', 'unknown')
                 ) AS failed,
                 COUNT(*) FILTER (WHERE status='applied') AS applied
               FROM organization.certificate_pushes
              WHERE job_id=$1`,
            [jobId]
        );
        const pending = Number(counts[0]?.pending ?? 0);
        if (pending > 0) return;
        const failed = Number(counts[0]?.failed ?? 0);
        const finalStatus = failed > 0 ? 'failed' : 'done';
        const job = await this.firmwareJobs.finishJob({
            kind: 'certificate',
            tenantId,
            jobId,
            status: finalStatus
        });
        if (job) {
            emitJobUpdated(
                this.certificateJobResponse(job, tenantId),
                tenantId,
                this.devicesEvents
            );
        }
    }

    private requiredStringMetadata(
        job: OperationJobSnapshot,
        key: string
    ): string {
        const value = job.metadata[key];
        if (typeof value !== 'string') {
            throw new Error(
                `certificate job ${job.id} missing metadata.${key}`
            );
        }
        return value;
    }

    private certificateJobResponse(
        job: OperationJobSnapshot,
        tenantId: string
    ): CertificateJobResponse {
        return {
            id: job.id,
            tenant_id: tenantId,
            certificate_id: this.requiredStringMetadata(job, 'certificateId'),
            slot: this.requiredStringMetadata(job, 'slot') as CertificateSlot,
            target_summary: (job.metadata.targetSummary as never) ?? {},
            status: job.status,
            started_at: job.startedAt,
            finished_at: job.endedAt,
            created_at: job.createdAt,
            created_by: job.createdBy
        };
    }
}
