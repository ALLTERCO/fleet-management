// Credential push worker. Per-(device, 'auth') lock, durable rows, restart-resume.

import {DevicesEventsFacade} from '@modules/devices/public/facade/devices.events.facade';
import {DevicesRegistryFacade} from '@modules/devices/public/facade/devices.registry.facade';
import {DevicesReportReadFacade} from '@modules/devices/public/facade/devices.reportRead.facade';
import {OrganizationFirmwareJobsFacade} from '@modules/organization/public/facade/organization.firmwareJobs.facade';
import {OrganizationJobsFacade} from '@modules/organization/public/facade/organization.jobs.facade';
import {Injectable} from '@nestjs/common';
import {envInt} from '@platform/config/envReader';
import {tuning} from '@platform/config/tuning';
import {callMethod, queryRows} from '@platform/database/PostgresProvider';
import {getLogger} from '@platform/shared/services/logging/logger';
import {runBoundedParallel} from '@platform/shared/services/runBoundedParallel';
import {formatError} from '@platform/shared/utils/formatError';
import {
    type LeaderPollHandle,
    LeaderPollWorker
} from '@platform/shared/workers/leaderPollWorker';

import {SlotLock} from '../../services/certificate/slotLock';
import {CredentialDigestCrypto} from '../../services/credential/digestCrypto';

import type {
    CredentialPushRow,
    JobAuthority
} from '@modules/organization/public/types/organization.types';

const LEADER_NAME = 'credential-push-worker';

const SLOT_KEY = 'auth';

interface QueuedRow {
    id: number;
    job_id: string;
    tenant_id: string;
    logical_device_id: number;
    device_id: string;
    ha1_old_hex: string | null;
    // null ha1_new_hex plus password_encrypted means clear-auth: SetAuth ha1=null, then delete
    ha1_new_hex: string | null;
    password_encrypted: string | null;
    requested_by: string | null;
    authority: JobAuthority;
    execution_id: string;
}

function pollIntervalMs(): number {
    return envInt('FM_CREDENTIAL_PUSH_POLL_INTERVAL_MS', 1_000, 100);
}
function concurrency(): number {
    return envInt('FM_CREDENTIAL_PUSH_CONCURRENCY', 8, 1);
}
function lockTimeoutMs(): number {
    return envInt('FM_CREDENTIAL_PUSH_LOCK_TIMEOUT_MS', 30_000, 1_000);
}
function pushTimeoutMs(): number {
    return envInt('FM_CREDENTIAL_PUSH_TIMEOUT_MS', 30_000, 1_000);
}

async function selectQueued(
    limit: number,
    lockNamespace: number
): Promise<QueuedRow[]> {
    return await queryRows<QueuedRow>(
        `WITH job_service AS MATERIALIZED (
             SELECT job_id, MAX(picked_up_at) AS last_picked
               FROM organization.credential_pushes
              GROUP BY job_id
         ), ranked AS MATERIALIZED (
             SELECT push.id,
                    push.job_id,
                    push.logical_device_id,
                    ROW_NUMBER() OVER (
                        PARTITION BY push.job_id ORDER BY push.id
                    ) AS job_rank,
                    service.last_picked AS job_last_picked
              FROM organization.credential_pushes push
               JOIN organization.credential_jobs job ON job.id = push.job_id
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
               JOIN organization.credential_pushes push
                 ON push.id = candidates.id
                AND device.organization_id = push.tenant_id
              ORDER BY candidates.logical_device_id, candidates.id
              FOR UPDATE OF device
         ), locked AS MATERIALIZED (
             SELECT bound.*,
                    pg_advisory_xact_lock(
                        ${lockNamespace},
                        bound.logical_device_id
                    ) AS identity_lock
               FROM bound
              ORDER BY bound.logical_device_id, bound.id
         ), claimable AS MATERIALIZED (
             SELECT push.id,
                    locked.logical_device_id,
                    locked.external_id
               FROM locked
               JOIN organization.credential_pushes push
                 ON push.id = locked.id
               JOIN organization.credential_jobs job
                 ON job.id = push.job_id
              WHERE push.status='queued'
                AND push.outcome_state='active'
                AND push.dispatch_state='queued'
                AND job.control_state='active'
              FOR UPDATE OF push, job SKIP LOCKED
         ), claimed AS (
             UPDATE organization.credential_pushes push
                SET status='in_progress',
                    picked_up_at=now(),
                    execution_id=gen_random_uuid(),
                    dispatch_state='claimed'
               FROM claimable
              WHERE push.id = claimable.id
          RETURNING push.id,
                    push.job_id,
                    push.tenant_id,
                    push.ha1_old_hex,
                    push.ha1_new_hex,
                    push.password_encrypted,
                    push.requested_by,
                    push.execution_id,
                    claimable.logical_device_id,
                    claimable.external_id
         )
         SELECT claimed.id,
                claimed.job_id::text,
                claimed.tenant_id::text,
                claimed.logical_device_id,
                claimed.external_id AS device_id,
                claimed.ha1_old_hex,
                claimed.ha1_new_hex,
                claimed.password_encrypted,
                claimed.requested_by,
                claimed.execution_id::text,
                job.authority
           FROM claimed
           JOIN organization.credential_jobs job ON job.id = claimed.job_id
          ORDER BY claimed.id`,
        [limit]
    );
}

// orgId-tagged so only same-tenant listeners receive the push event.
function emitPushRow(
    row: CredentialPushRow,
    orgId: string,
    devicesEvents: DevicesEventsFacade
): void {
    devicesEvents.processAndNotifyAll(
        {method: 'Credential.PushRow', params: {jobId: row.job_id, row}},
        {organizationId: orgId}
    );
}

// Delegates to fn_credential_finalize_ok/_cleared, the single source for credential writes
async function finalizeDeviceCredentialOk(row: QueuedRow): Promise<void> {
    if (row.ha1_new_hex === null) {
        await callMethod('organization.fn_credential_finalize_cleared', {
            p_tenant_id: row.tenant_id,
            p_device_id: row.device_id
        });
        return;
    }
    await callMethod('organization.fn_credential_finalize_ok', {
        p_tenant_id: row.tenant_id,
        p_device_id: row.device_id,
        p_password_encrypted: row.password_encrypted,
        p_ha1_hex: row.ha1_new_hex,
        p_rotated_by: row.requested_by ?? 'system:credential-push-worker'
    });
}

async function finalizeDeviceCredentialFailed(
    tenantId: string,
    deviceId: string,
    err: string
): Promise<void> {
    await callMethod('organization.fn_credential_finalize_failed', {
        p_tenant_id: tenantId,
        p_device_id: deviceId,
        p_error: err
    });
}

// Sentinel so processRow tells 'tenant moved' from a push failure; Retry would hit wrong tenant
export class TenantMovedError extends Error {
    constructor(deviceId: string, tenantId: string) {
        super(`device ${deviceId} no longer belongs to tenant ${tenantId}`);
        this.name = 'TenantMovedError';
    }
}

// row.tenant_id is the enqueuing org (immutable per the C2-2 invariant test).
async function assertDeviceStillBelongsToTenant(
    row: QueuedRow,
    devicesRead: DevicesReportReadFacade
): Promise<void> {
    const rows = (await queryRows(
        `SELECT 1
           FROM device.list d
          WHERE organization_id = $1
            AND external_id = $2
            AND ${devicesRead.notDeletedSql('d')}
          LIMIT 1`,
        [row.tenant_id, row.device_id]
    )) as unknown[];
    if (rows.length === 0) {
        throw new TenantMovedError(row.device_id, row.tenant_id);
    }
}

async function maybeFinalizeJob(
    jobId: string,
    tenantId: string,
    devicesEvents: DevicesEventsFacade,
    firmwareJobs: OrganizationFirmwareJobsFacade
): Promise<void> {
    const counts = await queryRows<{pending: string; failed: string}>(
        `SELECT
             COUNT(*) FILTER (WHERE outcome_state='active' AND status IN ('queued','in_progress')) AS pending,
             COUNT(*) FILTER (
                 WHERE status='failed' OR outcome_state IN ('stopped','unknown')
             ) AS failed
           FROM organization.credential_pushes
          WHERE job_id=$1 AND tenant_id=$2`,
        [jobId, tenantId]
    );
    if (Number(counts[0]?.pending ?? 0) > 0) return;
    const finalStatus = Number(counts[0]?.failed ?? 0) > 0 ? 'failed' : 'done';
    const job = await firmwareJobs.finishJob({
        kind: 'credential',
        tenantId,
        jobId,
        status: finalStatus
    });
    if (job) {
        devicesEvents.processAndNotifyAll(
            {
                method: 'Credential.JobUpdated',
                params: {jobId, status: job.status}
            },
            {organizationId: tenantId}
        );
    }
}

// One stuck row must not pin the batch.
const ROW_TIMEOUT_MS = envInt(
    'FM_CREDENTIAL_PUSH_ROW_TIMEOUT_MS',
    60_000,
    1_000
);

/** The credential push worker, as the app boot starts and stops it. */
interface CredentialPushBackgroundWork {
    start(): Promise<void>;
    stop(): void;
}

/** Drains queued credential pushes on the leader and reclaims stale in-flight rows. */
@Injectable()
export class CredentialPushWorker implements CredentialPushBackgroundWork {
    private readonly logger = getLogger('credential-push');

    private readonly worker: LeaderPollHandle;

    constructor(
        private readonly slotLock: SlotLock,
        private readonly leaderPollWorker: LeaderPollWorker,
        private readonly digestCrypto: CredentialDigestCrypto,
        private readonly devicesRegistry: DevicesRegistryFacade,
        private readonly devicesEvents: DevicesEventsFacade,
        private readonly devicesRead: DevicesReportReadFacade,
        private readonly jobs: OrganizationJobsFacade,
        private readonly firmwareJobs: OrganizationFirmwareJobsFacade
    ) {
        this.worker = this.leaderPollWorker.createLeaderPollWorker({
            leaderName: LEADER_NAME,
            logger: this.logger,
            pollIntervalMs,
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
        return selectQueued(limit, this.jobs.logicalDeviceLockNamespace);
    }

    public async __tickForTests(): Promise<void> {
        await this.worker.tickOnce();
    }

    private async reclaimStaleInFlight(): Promise<void> {
        const stale = await queryRows<{id: number}>(
            `UPDATE organization.credential_pushes
            SET status=CASE WHEN dispatch_state='dispatched' THEN 'unknown' ELSE 'queued' END,
                outcome_state = CASE WHEN dispatch_state='dispatched' THEN 'unknown' ELSE 'stopped' END,
                last_error = CASE WHEN dispatch_state='dispatched'
                    THEN 'fm_restart_after_credential_dispatch'
                    ELSE 'fm_restart_before_credential_dispatch' END
          WHERE status='in_progress'
            AND (picked_up_at IS NULL OR picked_up_at < now() - ($1 || ' ms')::interval)
      RETURNING id`,
            [pushTimeoutMs()]
        );
        if (stale.length > 0) {
            this.logger.warn(
                'Reclaimed %d in_progress credential push rows from a previous FM run',
                stale.length
            );
        }
    }

    private async runQueued(): Promise<void> {
        const rows = await selectQueued(
            concurrency(),
            this.jobs.logicalDeviceLockNamespace
        );
        if (rows.length === 0) return;
        await runBoundedParallel({
            tasks: rows,
            run: (r) => this.processRow(r),
            concurrency: concurrency(),
            perTaskTimeoutMs: ROW_TIMEOUT_MS,
            label: 'credential-push'
        });
    }

    private async processRow(row: QueuedRow): Promise<void> {
        let release: (() => void) | null = null;
        try {
            await this.firmwareJobs.markJobRunning({
                kind: 'credential',
                tenantId: row.tenant_id,
                jobId: row.job_id
            });
            release = await this.slotLock.acquire(
                row.device_id,
                SLOT_KEY,
                lockTimeoutMs()
            );
            await assertDeviceStillBelongsToTenant(row, this.devicesRead);
            const device = this.devicesRegistry.getDevice(row.device_id);
            if (!device) throw new Error('device offline');
            if (
                !(await this.firmwareJobs.jobAuthorityAllowsDispatch(
                    row.authority,
                    row.tenant_id,
                    row.device_id
                ))
            ) {
                await this.firmwareJobs.stopUnitBeforeDispatch({
                    kind: 'credential',
                    id: row.id,
                    executionId: row.execution_id,
                    reason: 'job_authority_no_longer_allows_dispatch'
                });
                return;
            }
            const digest =
                row.ha1_new_hex === null
                    ? null
                    : this.digestCrypto.decryptCredentialDigest(
                          row.ha1_new_hex,
                          row.tenant_id,
                          row.device_id
                      );
            if (
                !(await this.firmwareJobs.prepareUnitDispatch({
                    kind: 'credential',
                    id: row.id,
                    executionId: row.execution_id
                }))
            ) {
                return;
            }
            // Clear-auth still needs user='admin' and realm=<device-id>; hardware rejects all-null
            const isClear = row.ha1_new_hex === null;
            await device.sendRPC(
                'Shelly.SetAuth',
                isClear
                    ? {user: 'admin', realm: row.device_id, ha1: null}
                    : {
                          user: 'admin',
                          realm: row.device_id,
                          ha1: digest
                      },
                false,
                AbortSignal.timeout(pushTimeoutMs())
            );
            const updated = await this.jobs.markCredentialUnit({
                id: row.id,
                status: 'ok',
                lastError: null,
                executionId: row.execution_id
            });
            if (!updated) return;
            await finalizeDeviceCredentialOk(row);
            emitPushRow(updated, row.tenant_id, this.devicesEvents);
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            const updated = await this.jobs.markCredentialUnit({
                id: row.id,
                status: 'failed',
                lastError: msg,
                executionId: row.execution_id
            });
            if (!updated) return;
            await this.finalizeDeviceCredentialFailedSafely(row, msg);
            emitPushRow(updated, row.tenant_id, this.devicesEvents);
        } finally {
            if (release) release();
            await maybeFinalizeJob(
                row.job_id,
                row.tenant_id,
                this.devicesEvents,
                this.firmwareJobs
            ).catch((err) =>
                this.logger.warn(
                    'finalize credential job %s failed: %s',
                    row.job_id,
                    String(err)
                )
            );
        }
    }

    private async finalizeDeviceCredentialFailedSafely(
        row: QueuedRow,
        message: string
    ): Promise<void> {
        try {
            await finalizeDeviceCredentialFailed(
                row.tenant_id,
                row.device_id,
                message
            );
        } catch (error) {
            this.logger.warn(
                'credential failure finalization failed job=%s device=%s',
                row.job_id,
                row.device_id,
                {err: error}
            );
        }
    }
}
