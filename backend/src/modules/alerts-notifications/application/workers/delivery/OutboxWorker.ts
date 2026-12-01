/**
 * OutboxWorker — graphile-worker runner for delivery_jobs.
 *
 * Each alert-driven job gets a `delivery_send` task carrying the row
 * id. The task claims, decrypts secrets, calls the adapter, records
 * the attempt. graphile-worker owns retries; we flag the final attempt
 * so the domain row moves to a terminal state instead of stranding at
 * 'processing'.
 */

import {Injectable} from '@nestjs/common';
import {
    type JobHelpers,
    type Runner,
    run,
    type Task,
    type TaskList
} from 'graphile-worker';

import {tuning} from '../../../../../platform/config/tuning';
import * as PostgresProvider from '../../../../../platform/database/PostgresProvider';
import * as Observability from '../../../../../platform/observability/Observability';
import {watchPoolConnections} from '../../../../../platform/observability/services/dbPoolMetrics';
import {ObservabilityRecorder} from '../../../../../platform/observability/services/observabilityRecorder.service';
import {LeaderGate} from '../../../../../platform/redis/services/redisLeaderGate.service';
import {SecretCrypto} from '../../../../../platform/shared/secretCrypto';
import {BoundedMap} from '../../../../../platform/shared/services/boundedMap';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {logTenantEvent} from '../../../../../platform/shared/services/logging/tenantLogEvent';
import {runInTenantScope} from '../../../../../platform/shared/services/logScope';
import {formatError} from '../../../../../platform/shared/utils/formatError';
import {DevicesReadsFacade} from '../../../../devices/public/facade/devices.reads.facade';
import {OrganizationIntegrationConfigFacade} from '../../../../organization/public/facade/organization.integrationConfig.facade';
import * as AlertEvents from '../../services/AlertEvents';
import {OpenAlertSet} from '../../services/alert/openAlertSet';
import {Adapters} from '../../services/delivery/adapters';
import {
    type DeliveryAuditChannelKind,
    type DeliveryAuditOutcome,
    DeliveryRecipientAudit
} from '../../services/delivery/audit/DeliveryRecipientAudit';
import {
    type RecordedAttempt,
    recordDeliveryAttempt
} from '../../services/delivery/DeliveryAttemptRecorder';
import {DeliveryMetrics} from '../../services/delivery/DeliveryMetrics';
import {enforceDeliveryRateLimit} from '../../services/delivery/DeliveryRateLimiter';
import {withDeviceNotificationImage} from '../../services/delivery/deviceNotificationImage';
import {EmailTemplateResolver} from '../../services/delivery/emailTemplateResolver';
import {applyEmailRecipientSuppressions} from '../../services/delivery/RecipientSuppressionFilter';
import {
    endpointTemplateId,
    prepareTemplatedSend
} from '../../services/delivery/templatedSend';
import {MessageTemplateResolver} from '../../services/notification/messageTemplateResolver';
import {standardResolvedMessageTemplate} from '../../services/notification/standardMessageTemplate';
import {withOrganizationActivity} from '../../services/ports/organizationActivity.slot';
import {extractAdapterErrorFields} from '../../utils/delivery/alertsNotificationsAdapterError.util';
import {
    extractRecipient,
    severityForAudit
} from '../../utils/delivery/alertsNotificationsDeliveryAudit.util';
import {
    motionClearJobKey,
    offlineFireJobKey,
    stateHoldJobKey
} from '../../utils/delivery/alertsNotificationsOutboxJobKeys.util';
import {
    computeRetryAfterRunAt,
    isFinalAttempt
} from '../../utils/delivery/alertsNotificationsOutboxRetry.util';
import {classifyDeliveryFailure} from '../../utils/delivery/DeliveryFailureClassifier';

import type {Pool} from 'pg';
import type {config_rc_t} from '../../../../../platform/config';
import type {ChannelProvider} from '../../../../../types/api/channel';
import type {ReportExportPayload} from '../../../../energy/public/types/energy.reportExport.types';
import type {
    DeliveryEscalationStagePayload,
    DeliveryGroupFlushPayload,
    DeliveryRecordReconcilePayload,
    DeliverySendPayload,
    DigestFlushHandler,
    EscalationStageHandler,
    GroupFlushHandler,
    MotionClearHandler,
    MotionClearPayload,
    OfflineFireHandler,
    OfflineFirePayload,
    OfflineFireTaskPayload,
    ReportExportHandler,
    StateHoldHandler,
    StateHoldPayload,
    StateHoldTaskPayload
} from '../../types/delivery/alertsNotificationsOutbox.types';
import type {
    DeliveryAdapter,
    DeliveryContext,
    DeliveryPayload,
    DeliveryResult
} from '../../types/delivery/types';

const TASK_SEND = 'delivery_send';
const TASK_MOTION_CLEAR = 'motion_clear';
const TASK_OFFLINE_FIRE = 'device_offline_fire_pending';
const TASK_STATE_HOLD = 'entity_state_hold';
const TASK_GROUP_FLUSH = 'delivery_group_flush';
const TASK_GROUP_REPEAT_SWEEP = 'delivery_group_repeat_sweep';
const TASK_RECLAIM_STRANDED = 'delivery_job_reclaim_stranded';
const TASK_UNFLUSHED_SWEEP = 'delivery_group_unflushed_sweep';
const TASK_RECORD_RECONCILE = 'delivery_record_reconcile';
const TASK_ESCALATION_STAGE = 'delivery_escalation_stage';
const TASK_DIGEST_FLUSH = 'notification_digest_flush';
const TASK_REPORT_EXPORT = 'report_export';
const REPORT_EXPORT_QUEUE = 'report-export';
const RECLAIM_LEADER_NAME = 'outbox-reclaim-stranded';
const DIGEST_LEADER_NAME = 'notification-digest-flush';
// Bounds one sweep run; the rest is picked up by the next run.
const UNFLUSHED_SWEEP_LIMIT = 500;

// Many devices reconnect at once; one call per event-loop turn cancels them
// all. The limit is the cap in fn_cancel_scheduled_worker_jobs.
const OFFLINE_FIRE_CANCEL_BATCH_LIMIT = 500;

interface QueuedOfflineFireCancel {
    ruleId: number;
    deviceId: number;
    resolve: (cancelled: boolean) => void;
}

async function removeScheduledWorkerJobs(
    keys: readonly string[]
): Promise<void> {
    if (keys.length === 1) {
        await PostgresProvider.callMethod(
            'notifications.fn_cancel_scheduled_worker_job',
            {p_key: keys[0]}
        );
        return;
    }
    await PostgresProvider.callMethod(
        'notifications.fn_cancel_scheduled_worker_jobs',
        {p_keys: keys}
    );
}

// The tenant of a task is the organization its payload names. A task with no
// organization (a sweep over all tenants) writes lines of no tenant.
async function groupOrganizationId(
    groupId: number
): Promise<string | undefined> {
    const rows = await PostgresProvider.queryRows<{organization_id: string}>(
        'SELECT organization_id FROM notifications.delivery_group WHERE id=$1',
        [groupId]
    );
    return rows[0]?.organization_id;
}

function tenantOfPayload(payload: unknown): string | undefined {
    const input = payload as {organizationId?: unknown; orgId?: unknown} | null;
    const organizationId = input?.organizationId ?? input?.orgId;
    return typeof organizationId === 'string' ? organizationId : undefined;
}

// --- Per-job processing --------------------------------------------------

interface ClaimedJob {
    id: number;
    organization_id: string;
    alert_id: number | null;
    inbox_item_id: number | null;
    endpoint_id: number;
    provider: ChannelProvider;
    endpoint_name: string;
    endpoint_enabled: boolean;
    endpoint_config: Record<string, unknown>;
    attempt_count: number;
    in_quiet_hours: boolean;
    auto_disabled: boolean;
}

async function claim(deliveryJobId: number): Promise<ClaimedJob | undefined> {
    const result = await PostgresProvider.callMethod(
        'notifications.fn_delivery_job_claim',
        {p_id: deliveryJobId}
    );
    return result?.rows?.[0] as ClaimedJob | undefined;
}

async function releaseJob(jobId: number): Promise<void> {
    await PostgresProvider.callMethod('notifications.fn_delivery_job_release', {
        p_id: jobId
    });
}

function emitDeliveryUpdated(
    organizationId: string,
    jobId: number,
    endpointId: number,
    jobState: string
): void {
    AlertEvents.emitNotificationDeliveryUpdated({
        organizationId,
        jobId,
        endpointId,
        state: jobState
    });
}

interface ProcessJobInput {
    payload: DeliverySendPayload;
    finalAttempt: boolean;
    helpers: JobHelpers;
}

// Returns true if the gate marked the job failed; caller bails out.
async function rejectIfEndpointUnavailable(job: ClaimedJob): Promise<boolean> {
    if (!job.endpoint_enabled || job.auto_disabled) {
        const reason = job.auto_disabled
            ? 'endpoint auto-disabled after repeated failures'
            : 'endpoint disabled';
        await markJobFailed(job, reason);
        return true;
    }
    return false;
}

async function markJobFailed(job: ClaimedJob, reason: string): Promise<void> {
    const attempt = await recordDeliveryAttempt({
        jobId: job.id,
        result: {state: 'failed', errorMessage: reason},
        final: true
    });
    emitDeliveryUpdated(
        job.organization_id,
        job.id,
        job.endpoint_id,
        attempt?.job_state ?? 'dead_letter'
    );
}

interface AdapterCall {
    adapter: DeliveryAdapter;
    message: DeliveryPayload;
    context: DeliveryContext;
}

async function applyDeliveryRateLimit(input: {
    context: DeliveryContext;
    provider: ChannelProvider;
}): Promise<DeliveryResult | null> {
    const decision = await enforceDeliveryRateLimit(input);
    if (decision.allowed) return null;
    // A throttle is a "not now", not a failed send: defer fresh so it neither
    // consumes the retry budget nor records a failed attempt.
    return {
        state: 'failed',
        retryAfterSec: decision.retryAfterSec,
        errorMessage: `delivery rate limited: ${decision.reason}`,
        deferWithoutAttempt: true
    };
}

interface FinalizeInput {
    job: ClaimedJob;
    result: DeliveryResult;
    finalAttempt: boolean;
}

// Re-write the 'succeeded' state for a delivery whose inline record failed.
// Throws so graphile-worker retries; never re-invokes the adapter.
async function reconcileRecord(
    payload: DeliveryRecordReconcilePayload
): Promise<void> {
    const attempt = await recordDeliveryAttempt({
        jobId: payload.deliveryJobId,
        result: {
            state: 'succeeded',
            httpStatus: payload.httpStatus ?? null,
            providerCode: payload.providerCode ?? null
        },
        final: true
    });
    Observability.incrementCounter('outbox_record_reconcile_recovered');
    emitDeliveryUpdated(
        payload.organizationId,
        payload.deliveryJobId,
        payload.endpointId,
        attempt?.job_state ?? 'succeeded'
    );
}

async function quietHoursResumeAt(endpointId: number): Promise<Date | null> {
    const res = await PostgresProvider.callMethod(
        'notifications.fn_channel_quiet_hours_until',
        {p_endpoint_id: endpointId}
    );
    const row = res?.rows?.[0] as
        | {fn_channel_quiet_hours_until?: string | null}
        | undefined;
    const until = row?.fn_channel_quiet_hours_until;
    return typeof until === 'string' ? new Date(until) : null;
}

// A prepared send either carries the context to deliver with, or a terminal
// result that short-circuits the attempt (secret-decrypt failure, all
// recipients suppressed).
type PreparedDelivery =
    | {kind: 'deliver'; context: DeliveryContext}
    | {kind: 'short_circuit'; result: DeliveryResult};

// Strategy maps — no switch in business logic.
const CHANNEL_KIND_BY_PROVIDER: Record<
    ChannelProvider,
    DeliveryAuditChannelKind
> = {
    email_smtp: 'email',
    generic_webhook: 'webhook',
    slack_webhook: 'slack',
    teams_workflow_webhook: 'teams',
    telegram_bot: 'telegram',
    push_fcm: 'push',
    sms_twilio: 'sms',
    voice_twilio: 'voice',
    webhook_signed: 'webhook'
};

const AUDIT_OUTCOME_BY_DELIVERY_STATE: Record<
    DeliveryResult['state'],
    DeliveryAuditOutcome
> = {
    succeeded: 'sent',
    failed: 'failed'
};

function providerToChannelKind(
    provider: ChannelProvider
): DeliveryAuditChannelKind {
    return CHANNEL_KIND_BY_PROVIDER[provider];
}

function outcomeFromResult(result: DeliveryResult): DeliveryAuditOutcome {
    return AUDIT_OUTCOME_BY_DELIVERY_STATE[result.state];
}

function buildAuditRecord(
    job: ClaimedJob,
    message: DeliveryPayload,
    result: DeliveryResult
) {
    return {
        organizationId: job.organization_id,
        channelKind: providerToChannelKind(job.provider),
        recipient: extractRecipient(job.provider, job.endpoint_config),
        outcome: outcomeFromResult(result),
        alertId: message.alertId ?? null,
        ruleId: message.ruleId ?? null,
        channelId: job.endpoint_id,
        provider: job.provider,
        providerMessageId: result.providerCode ?? null,
        errorCode: result.errorMessage ? String(result.httpStatus ?? '') : null,
        severity: severityForAudit(message)
    };
}

/** What the outbox worker offers its takers and the app boot: register task handlers, queue and cancel delivery jobs, start and stop. */
export interface OutboxWorkerContract
    extends Pick<
        OutboxWorker,
        | 'registerMotionClearHandler'
        | 'registerOfflineFireHandler'
        | 'registerStateHoldHandler'
        | 'registerGroupFlushHandler'
        | 'registerEscalationStageHandler'
        | 'registerDigestFlushHandler'
        | 'registerReportExportHandler'
        | 'enqueueSend'
        | 'enqueueReportExport'
        | 'abortPendingJob'
        | 'enqueueGroupFlush'
        | 'enqueueEscalationStage'
        | 'enqueueMotionClear'
        | 'cancelMotionClear'
        | 'enqueueOfflineFire'
        | 'cancelOfflineFire'
        | 'enqueueStateHold'
        | 'cancelStateHold'
        | 'start'
        | 'stop'
        | 'invalidateOutboxSecretsCache'
    > {}

@Injectable()
export class OutboxWorker implements OutboxWorkerContract {
    constructor(
        private readonly deliveryMetrics: DeliveryMetrics,
        private readonly openAlertSet: OpenAlertSet,
        private readonly emailTemplateResolver: EmailTemplateResolver,
        private readonly messageTemplateResolver: MessageTemplateResolver,
        private readonly adapters: Adapters,
        private readonly leaderGate: LeaderGate,
        private readonly secretCrypto: SecretCrypto,
        private readonly integrationConfig: OrganizationIntegrationConfigFacade,
        private readonly devicesReads: DevicesReadsFacade,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    private readonly logger = getLogger('OutboxWorker');

    private runner: Runner | null = null;

    private outboxPool: Pool | null = null;

    // --- Job handlers --------------------------------------------------------

    private motionClearHandler: MotionClearHandler | null = null;

    private offlineFireHandler: OfflineFireHandler | null = null;

    private stateHoldHandler: StateHoldHandler | null = null;

    /** Flush handler lives in AlertEngine (has the DeliveryPayload builder). */
    private groupFlushHandler: GroupFlushHandler | null = null;

    private escalationStageHandler: EscalationStageHandler | null = null;

    private digestFlushHandler: DigestFlushHandler | null = null;

    // Runs a queued raw report export. Scope is resolved before the job is queued,
    // so the handler needs no CommandSender and survives a worker restart.
    private reportExportHandler: ReportExportHandler | null = null;

    private queuedOfflineFireCancels = new Map<
        string,
        QueuedOfflineFireCancel[]
    >();

    private offlineFireCancelsScheduled = false;

    // Per-(endpointId, updated_at) cache of decrypted secrets. Writes through
    // endpointSecretStore bump updated_at, so stale entries become unreachable
    // as soon as the SQL row is updated — no explicit invalidation needed.
    private readonly secretsCache = new BoundedMap<
        string,
        Record<string, unknown>
    >({
        maxSize: tuning.delivery.outboxSecretsCacheMax,
        ttlMs: tuning.delivery.outboxSecretsCacheTtlMs
    });

    // Adapter: PostgresProvider.queryRows → PgClientLike shape. The audit
    // class wants `query(sql, values) → {rows}`; queryRows returns rows[]
    // directly.
    private readonly auditPgClient = {
        async query<R>(sql: string, values?: ReadonlyArray<unknown>) {
            const rows = await PostgresProvider.queryRows<R>(sql, values ?? []);
            return {rows};
        }
    };

    private readonly auditRecorder = new DeliveryRecipientAudit(
        this.auditPgClient
    );

    registerMotionClearHandler(h: MotionClearHandler): void {
        this.motionClearHandler = h;
    }

    registerOfflineFireHandler(h: OfflineFireHandler): void {
        this.offlineFireHandler = h;
    }

    private async runOfflineFireTask(payload: unknown): Promise<void> {
        if (!this.offlineFireHandler) {
            this.logger.warn(
                'device_offline_fire_pending fired without handler'
            );
            return;
        }
        await this.offlineFireHandler(payload as OfflineFireTaskPayload);
    }

    registerStateHoldHandler(h: StateHoldHandler): void {
        this.stateHoldHandler = h;
    }

    // The graphile task that fires a held entity_state alert when its timer
    // elapses. Named (not inline in start's taskList) so an integration test can
    // run the real wiring against a real runner and prove the durable path.
    private async runStateHoldTask(payload: unknown): Promise<void> {
        if (!this.stateHoldHandler) {
            this.logger.warn('entity_state_hold fired without handler');
            return;
        }
        await this.stateHoldHandler(payload as StateHoldTaskPayload);
    }

    registerGroupFlushHandler(h: GroupFlushHandler): void {
        this.groupFlushHandler = h;
    }

    registerEscalationStageHandler(handler: EscalationStageHandler): void {
        this.escalationStageHandler = handler;
    }

    registerDigestFlushHandler(handler: DigestFlushHandler): void {
        this.digestFlushHandler = handler;
    }

    registerReportExportHandler(handler: ReportExportHandler): void {
        this.reportExportHandler = handler;
    }

    // --- Enqueue API ---------------------------------------------------------

    /** Called by AlertEngine after delivery_jobs rows are inserted. */
    async enqueueSend(payload: DeliverySendPayload): Promise<void> {
        if (!this.runner) {
            this.logger.warn(
                'enqueueSend before OutboxWorker.start — dropping job %d',
                payload.deliveryJobId
            );
            return;
        }

        const owners = await PostgresProvider.queryRows<{
            organization_id: string;
        }>(
            'SELECT organization_id FROM notifications.delivery_jobs WHERE id=$1',
            [payload.deliveryJobId]
        );
        const organizationId = owners[0]?.organization_id;
        if (!organizationId) return;
        return withOrganizationActivity(
            {organizationId, kind: 'dispatch'},
            async () => {
                if (!this.runner) {
                    this.logger.warn(
                        'enqueueSend before OutboxWorker.start — dropping job %d',
                        payload.deliveryJobId
                    );
                    return;
                }
                await this.runner.addJob(TASK_SEND, payload, {
                    maxAttempts: tuning.delivery.outboxMaxAttempts
                });
            }
        );
    }

    // Queue a raw report export for durable, restart-surviving execution. Throws
    // when the worker is not running so the caller can fall back to in-process.
    async enqueueReportExport(
        payload: ReportExportPayload,
        jobKey?: string
    ): Promise<void> {
        if (!this.runner) throw new Error('OutboxWorker not started');

        const enqueue = async () => {
            if (!this.runner) throw new Error('OutboxWorker not started');
            await this.runner.addJob(TASK_REPORT_EXPORT, payload, {
                queueName: REPORT_EXPORT_QUEUE,
                maxAttempts: tuning.report.exportMaxAttempts,
                ...(jobKey
                    ? {jobKey, jobKeyMode: 'preserve_run_at' as const}
                    : {})
            });
        };
        return payload.orgId
            ? withOrganizationActivity(
                  {organizationId: payload.orgId, kind: 'dispatch'},
                  enqueue
              )
            : enqueue();
    }

    /** Mark a delivery_job as failed before it has been claimed and sent.
     *  Used by AlertEngine when dispatch / flush-enqueue raises an error
     *  and would otherwise leave the queued row orphaned (no graphile-worker
     *  job will ever pick it up).
     *
     *  Symmetric to the internal markJobFailed() used after claim — same
     *  recordDeliveryAttempt(..., final=true) call, plus the WS delivery-updated emit.
     */
    async abortPendingJob(input: {
        jobId: number;
        organizationId: string;
        endpointId: number;
        reason: string;
    }): Promise<void> {
        const attempt = await recordDeliveryAttempt({
            jobId: input.jobId,
            result: {state: 'failed', errorMessage: input.reason},
            final: true
        });
        emitDeliveryUpdated(
            input.organizationId,
            input.jobId,
            input.endpointId,
            attempt?.job_state ?? 'dead_letter'
        );
    }

    /** Schedule a group flush. jobKeyMode=replace so multiple alerts landing
     *  in the same open group share one flush run. `force` triggers the
     *  storm-cap immediate flush (runAt=now). */
    async enqueueGroupFlush(
        groupId: number,
        runAt: Date,
        force = false
    ): Promise<void> {
        if (!this.runner) {
            this.logger.warn(
                'enqueueGroupFlush before OutboxWorker.start — dropping group %d',
                groupId
            );
            return;
        }

        const organizationId = await groupOrganizationId(groupId);
        if (!organizationId) return;
        return withOrganizationActivity(
            {organizationId, kind: 'dispatch'},
            async () => {
                if (!this.runner) {
                    this.logger.warn(
                        'enqueueGroupFlush before OutboxWorker.start — dropping group %d',
                        groupId
                    );
                    return;
                }
                await this.runner.addJob(
                    TASK_GROUP_FLUSH,
                    {groupId} as DeliveryGroupFlushPayload,
                    {
                        runAt,
                        jobKey: `group_flush:${groupId}`,
                        jobKeyMode: force ? 'replace' : 'preserve_run_at',
                        maxAttempts: tuning.delivery.outboxMaxAttempts
                    }
                );
            }
        );
    }

    async enqueueEscalationStage(
        payload: DeliveryEscalationStagePayload,
        runAt: Date
    ): Promise<void> {
        if (!this.runner) {
            this.logger.warn(
                'enqueueEscalationStage before OutboxWorker.start — dropping alert %d stage %s',
                payload.alertId,
                payload.stageId
            );
            return;
        }

        return withOrganizationActivity(
            {organizationId: payload.organizationId, kind: 'dispatch'},
            async () => {
                if (!this.runner) {
                    this.logger.warn(
                        'enqueueEscalationStage before OutboxWorker.start — dropping alert %d stage %s',
                        payload.alertId,
                        payload.stageId
                    );
                    return;
                }
                await this.runner.addJob(TASK_ESCALATION_STAGE, payload, {
                    runAt,
                    jobKey: `delivery_escalation:${payload.alertId}:${payload.stageId}`,
                    jobKeyMode: 'preserve_run_at',
                    maxAttempts: tuning.delivery.outboxMaxAttempts
                });
            }
        );
    }

    /** Schedule a motion auto-resolve. Re-invoking replaces the pending row. */
    async enqueueMotionClear(
        payload: MotionClearPayload,
        runAt: Date
    ): Promise<void> {
        if (!this.runner) {
            this.logger.warn(
                'enqueueMotionClear before OutboxWorker.start — dropping rule %d',
                payload.ruleId
            );
            return;
        }

        return withOrganizationActivity(
            {organizationId: payload.organizationId, kind: 'dispatch'},
            async () => {
                if (!this.runner) {
                    this.logger.warn(
                        'enqueueMotionClear before OutboxWorker.start — dropping rule %d',
                        payload.ruleId
                    );
                    return;
                }
                await this.runner.addJob(TASK_MOTION_CLEAR, payload, {
                    runAt,
                    jobKey: motionClearJobKey(
                        payload.ruleId,
                        payload.fingerprint
                    ),
                    jobKeyMode: 'replace'
                });
            }
        );
    }

    /**
     * Cancel a pending motion-clear task. Returns true on success, false on
     * DB error so the caller can flag "auto-resolve may still fire" — the
     * old swallow-and-warn variant let an ack-after-DB-blip silently
     * re-trigger the motion-clear callback.
     */
    async cancelMotionClear(
        ruleId: number,
        fingerprint: string
    ): Promise<boolean> {
        try {
            await PostgresProvider.callMethod(
                'notifications.fn_cancel_scheduled_worker_job',
                {p_key: motionClearJobKey(ruleId, fingerprint)}
            );
            return true;
        } catch (err) {
            this.observabilityRecorder.incrementCounter(
                'outbox_motion_clear_cancel_errors'
            );
            this.logger.error(
                'cancelMotionClear rule=%d fingerprint=%s failed — auto-resolve may still fire',
                ruleId,
                fingerprint,
                {err}
            );
            return false;
        }
    }

    // jobKeyMode='replace' so a second disconnect resets the timer.
    async enqueueOfflineFire(
        payload: OfflineFirePayload,
        runAt: Date
    ): Promise<void> {
        if (!this.runner) {
            this.logger.warn(
                'enqueueOfflineFire before OutboxWorker.start — dropping rule %d',
                payload.ruleId
            );
            return;
        }

        return withOrganizationActivity(
            {organizationId: payload.organizationId, kind: 'dispatch'},
            async () => {
                if (!this.runner) {
                    this.logger.warn(
                        'enqueueOfflineFire before OutboxWorker.start — dropping rule %d',
                        payload.ruleId
                    );
                    return;
                }
                const jobKey = offlineFireJobKey(
                    payload.ruleId,
                    payload.deviceId
                );
                // Known before the job exists, so a reconnect on any process cancels it.
                this.openAlertSet.noteOfflineFireScheduled(
                    payload.organizationId,
                    jobKey
                );
                // A cancel queued before this disconnect is older; sent later it would remove the new timer.
                const superseded = this.takeQueuedOfflineFireCancels(jobKey);
                try {
                    await this.runner.addJob(TASK_OFFLINE_FIRE, payload, {
                        runAt,
                        jobKey,
                        jobKeyMode: 'replace'
                    });
                } catch (err) {
                    this.requeueOfflineFireCancels(jobKey, superseded);
                    throw err;
                }
                for (const cancel of superseded) cancel.resolve(true);
            }
        );
    }

    cancelOfflineFire(ruleId: number, deviceId: number): Promise<boolean> {
        return new Promise((resolve) => {
            this.requeueOfflineFireCancels(
                offlineFireJobKey(ruleId, deviceId),
                [{ruleId, deviceId, resolve}]
            );
        });
    }

    private takeQueuedOfflineFireCancels(
        jobKey: string
    ): QueuedOfflineFireCancel[] {
        const queued = this.queuedOfflineFireCancels.get(jobKey) ?? [];
        this.queuedOfflineFireCancels.delete(jobKey);
        return queued;
    }

    private requeueOfflineFireCancels(
        jobKey: string,
        cancels: readonly QueuedOfflineFireCancel[]
    ): void {
        if (cancels.length === 0) return;
        this.queuedOfflineFireCancels.set(jobKey, [
            ...(this.queuedOfflineFireCancels.get(jobKey) ?? []),
            ...cancels
        ]);
        if (this.offlineFireCancelsScheduled) return;
        this.offlineFireCancelsScheduled = true;
        setImmediate(this.sendQueuedOfflineFireCancels.bind(this));
    }

    private sendQueuedOfflineFireCancels(): void {
        this.offlineFireCancelsScheduled = false;
        const queued = [...this.queuedOfflineFireCancels];
        this.queuedOfflineFireCancels = new Map();
        for (
            let i = 0;
            i < queued.length;
            i += OFFLINE_FIRE_CANCEL_BATCH_LIMIT
        ) {
            void this.sendOfflineFireCancels(
                new Map(queued.slice(i, i + OFFLINE_FIRE_CANCEL_BATCH_LIMIT))
            );
        }
    }

    private async sendOfflineFireCancels(
        batch: ReadonlyMap<string, readonly QueuedOfflineFireCancel[]>
    ): Promise<void> {
        const cancelled = await removeScheduledWorkerJobs([
            ...batch.keys()
        ]).then(
            () => true,
            (err: unknown) => this.reportFailedOfflineFireCancels(batch, err)
        );
        for (const cancels of batch.values()) {
            for (const cancel of cancels) cancel.resolve(cancelled);
        }
    }

    private reportFailedOfflineFireCancels(
        batch: ReadonlyMap<string, readonly QueuedOfflineFireCancel[]>,
        err: unknown
    ): false {
        for (const cancels of batch.values()) {
            for (const {ruleId, deviceId} of cancels) {
                this.observabilityRecorder.incrementCounter(
                    'outbox_offline_fire_cancel_errors'
                );
                this.logger.error(
                    'cancelOfflineFire rule=%d deviceId=%d failed — deferred fire may still arrive',
                    ruleId,
                    deviceId,
                    {err}
                );
            }
        }
        return false;
    }

    // jobKeyMode='replace' so re-entering the target state resets the hold timer.
    async enqueueStateHold(
        payload: StateHoldPayload,
        runAt: Date
    ): Promise<void> {
        if (!this.runner) {
            this.logger.warn(
                'enqueueStateHold before OutboxWorker.start — dropping rule %d',
                payload.ruleId
            );
            return;
        }

        return withOrganizationActivity(
            {organizationId: payload.organizationId, kind: 'dispatch'},
            async () => {
                if (!this.runner) {
                    this.logger.warn(
                        'enqueueStateHold before OutboxWorker.start — dropping rule %d',
                        payload.ruleId
                    );
                    return;
                }
                await this.runner.addJob(TASK_STATE_HOLD, payload, {
                    runAt,
                    jobKey: stateHoldJobKey(
                        payload.ruleId,
                        payload.deviceId,
                        payload.component,
                        payload.field
                    ),
                    jobKeyMode: 'replace'
                });
            }
        );
    }

    async cancelStateHold(
        ruleId: number,
        deviceId: number,
        component: string,
        field: string
    ): Promise<boolean> {
        try {
            await PostgresProvider.callMethod(
                'notifications.fn_cancel_scheduled_worker_job',
                {p_key: stateHoldJobKey(ruleId, deviceId, component, field)}
            );
            return true;
        } catch (err) {
            this.observabilityRecorder.incrementCounter(
                'outbox_state_hold_cancel_errors'
            );
            this.logger.error(
                'cancelStateHold rule=%d deviceId=%d %s.%s failed',
                ruleId,
                deviceId,
                component,
                field,
                {err}
            );
            return false;
        }
    }

    // --- Lifecycle -----------------------------------------------------------

    // graphile expands `*/N` over minutes 0..59, so N>=60 silently collapses to a
    // single run at :00 (hourly). Clamp to [1,59] and warn so an interval config
    // above an hour degrades loudly instead of changing cadence behind our back.
    cronMinuteInterval(minutes: number, label: string): number {
        const clamped = Math.min(59, Math.max(1, Math.floor(minutes)));
        if (clamped !== minutes) {
            this.logger.warn(
                'cron %s interval %d min clamped to %d (must be 1-59 for a minute schedule)',
                label,
                minutes,
                clamped
            );
        }
        return clamped;
    }

    private scopeTasksToPayloadTenant(tasks: TaskList): TaskList {
        const scoped: TaskList = {};
        for (const [name, task] of Object.entries(tasks)) {
            if (!task) continue;
            const scopedTask: Task = async (payload, helpers) => {
                const tenantId =
                    name === TASK_GROUP_FLUSH
                        ? await groupOrganizationId(
                              (payload as DeliveryGroupFlushPayload).groupId
                          )
                        : tenantOfPayload(payload);
                if (name === TASK_GROUP_FLUSH && !tenantId) return;
                return runInTenantScope(tenantId, async () => {
                    try {
                        if (tenantId) {
                            await withOrganizationActivity(
                                {organizationId: tenantId, kind: 'dispatch'},
                                async () => task(payload, helpers)
                            );
                        } else {
                            await task(payload, helpers);
                        }
                    } catch (err) {
                        if (
                            err instanceof Error &&
                            err.message === 'organization_deletion_fenced'
                        )
                            return;
                        logTenantEvent(
                            this.logger,
                            'warn',
                            tenantId,
                            'outbox_task_failed',
                            err
                        );
                        throw err;
                    }
                });
            };
            scoped[name] = scopedTask;
        }
        return scoped;
    }

    async start(storageConfig: config_rc_t['internalStorage']): Promise<void> {
        if (this.runner) return;
        const connectionString =
            PostgresProvider.buildConnectionString(storageConfig);
        if (!connectionString) {
            throw new Error(
                'OutboxWorker.start: internalStorage.connection config is missing'
            );
        }
        // Leader gate so only one pod actually runs the reclaim sweep per
        // cycle even though graphile schedules the cron on every worker.
        void this.leaderGate.startLeaderGate(RECLAIM_LEADER_NAME);
        void this.leaderGate.startLeaderGate(DIGEST_LEADER_NAME);
        const pool = PostgresProvider.createManagedPool(
            connectionString,
            tuning.db.outboxPoolMax,
            'fleet-outbox'
        );
        watchPoolConnections('outbox', pool);
        this.outboxPool = pool;
        this.observabilityRecorder.registerModule('dbOutboxPool', {
            stats: () =>
                PostgresProvider.poolObservabilityStats(this.outboxPool ?? {}),
            topology: {
                role: 'sink',
                cluster: 'storage',
                upstreams: ['notificationDelivery'],
                label: 'Database Outbox',
                description: 'Graphile Worker PostgreSQL pool',
                route: '/monitoring/database'
            }
        });
        try {
            this.runner = await run({
                pgPool: pool,
                concurrency: tuning.delivery.outboxConcurrency,
                noHandleSignals: true, // the app boot owns SIGTERM/SIGINT
                crontab: [
                    `*/${this.cronMinuteInterval(Math.floor(tuning.alert.groupIntervalSec / 60), 'group-repeat-sweep')} * * * * ${TASK_GROUP_REPEAT_SWEEP}`,
                    `*/${this.cronMinuteInterval(tuning.delivery.outboxReclaimIntervalMinutes, 'reclaim-stranded')} * * * * ${TASK_RECLAIM_STRANDED}`,
                    `*/${this.cronMinuteInterval(tuning.delivery.outboxReclaimIntervalMinutes, 'unflushed-sweep')} * * * * ${TASK_UNFLUSHED_SWEEP}`,
                    `*/${this.cronMinuteInterval(tuning.delivery.digestFlushIntervalMinutes, 'digest-flush')} * * * * ${TASK_DIGEST_FLUSH}`
                ].join('\n'),
                taskList: this.scopeTasksToPayloadTenant({
                    [TASK_SEND]: async (payload, helpers) => {
                        await this.processSendJob({
                            payload: payload as DeliverySendPayload,
                            finalAttempt: isFinalAttempt(helpers.job),
                            helpers
                        });
                    },
                    [TASK_MOTION_CLEAR]: async (payload) => {
                        if (!this.motionClearHandler) {
                            this.logger.warn(
                                'motion_clear fired without handler'
                            );
                            return;
                        }
                        await this.motionClearHandler(
                            payload as MotionClearPayload
                        );
                    },
                    [TASK_OFFLINE_FIRE]: this.runOfflineFireTask.bind(this),
                    [TASK_STATE_HOLD]: this.runStateHoldTask.bind(this),
                    [TASK_GROUP_FLUSH]: async (payload) => {
                        if (!this.groupFlushHandler) {
                            this.logger.warn(
                                'delivery_group_flush fired without handler'
                            );
                            return;
                        }
                        const p = payload as DeliveryGroupFlushPayload;
                        await this.groupFlushHandler(p.groupId);
                    },
                    [TASK_GROUP_REPEAT_SWEEP]: async () => {
                        await this.sweepRepeatDueGroups();
                    },
                    [TASK_RECLAIM_STRANDED]: async () => {
                        await this.reclaimStrandedJobs();
                    },
                    [TASK_UNFLUSHED_SWEEP]: async () => {
                        await this.sweepUnflushedGroups();
                    },
                    [TASK_RECORD_RECONCILE]: async (payload) => {
                        await reconcileRecord(
                            payload as DeliveryRecordReconcilePayload
                        );
                    },
                    [TASK_ESCALATION_STAGE]: async (payload) => {
                        if (!this.escalationStageHandler) {
                            this.logger.warn(
                                'delivery_escalation_stage fired without handler'
                            );
                            return;
                        }
                        await this.escalationStageHandler(
                            payload as DeliveryEscalationStagePayload
                        );
                    },
                    [TASK_DIGEST_FLUSH]: async () => {
                        await this.flushNotificationDigests();
                    },
                    [TASK_REPORT_EXPORT]: async (payload) => {
                        if (!this.reportExportHandler) {
                            this.logger.warn(
                                'report_export fired without handler'
                            );
                            return;
                        }
                        await this.reportExportHandler(
                            payload as ReportExportPayload
                        );
                    }
                })
            });
        } catch (error) {
            await pool.end().catch(() => undefined);
            this.outboxPool = null;
            throw error;
        }
        this.logger.info(
            'OutboxWorker started — concurrency %d',
            tuning.delivery.outboxConcurrency
        );
        this.deliveryMetrics.startDeliveryMetricsPolling(
            tuning.delivery.metricsPollMs
        );
    }

    // --- Repeat-interval sweep ----------------------------------------------

    // Crash-recovery: mark delivery_jobs stuck in 'processing' as 'failed'
    // (outcome unknown). The original DeliveryPayload lives in graphile_worker
    // and is unrecoverable once that row is gone — returning the domain row
    // to 'queued' would leave an orphan no scanner could pick up, and risks
    // a double-send if the adapter actually delivered before the crash.
    // Operator can manually re-trigger via the UI on observed failures.
    private async reclaimStrandedJobs(
        options: {requireLeadership?: boolean} = {}
    ): Promise<number> {
        if (
            (options.requireLeadership ?? true) &&
            !this.leaderGate.isLeader(RECLAIM_LEADER_NAME)
        ) {
            return 0;
        }
        try {
            const result = await PostgresProvider.callMethod(
                'notifications.fn_delivery_job_reclaim_stranded',
                {p_stale_ms: tuning.delivery.outboxReclaimStaleMs}
            );
            const reclaimed = Number(
                result?.rows?.[0]?.fn_delivery_job_reclaim_stranded ?? 0
            );
            if (reclaimed > 0) {
                this.logger.warn(
                    'outbox reclaim: marked %d stranded jobs as failed (outcome unknown)',
                    reclaimed
                );
                this.observabilityRecorder.incrementCounter(
                    'outbox_jobs_reclaimed',
                    reclaimed
                );
            }
            return reclaimed;
        } catch (err) {
            // Count it: a persistent failure here silently strands 'processing'
            // rows forever, so it must be visible to monitoring, not just logs.
            this.observabilityRecorder.incrementCounter(
                'outbox_reclaim_sweep_errors'
            );
            this.logger.error('outbox reclaim sweep failed', {err});
            return 0;
        }
    }

    // Re-queues a flush lost after its alert committed; safe to repeat because the
    // flush reloads from the database and a job is claimed only while 'queued'.
    private async sweepUnflushedGroups(
        options: {requireLeadership?: boolean} = {}
    ): Promise<number> {
        if (
            (options.requireLeadership ?? true) &&
            !this.leaderGate.isLeader(RECLAIM_LEADER_NAME)
        ) {
            return 0;
        }
        try {
            const result = await PostgresProvider.callMethod(
                'notifications.fn_delivery_group_unflushed_list',
                {
                    p_min_age_ms: tuning.delivery.outboxUnflushedStaleMs,
                    p_max_age_ms: tuning.delivery.outboxUnflushedMaxAgeMs,
                    p_limit: UNFLUSHED_SWEEP_LIMIT
                }
            );
            const rows = (result?.rows ?? []) as Array<{group_id: number}>;
            for (const {group_id} of rows) {
                await this.enqueueGroupFlush(Number(group_id), new Date());
            }
            if (rows.length > 0) {
                this.logger.warn(
                    'outbox unflushed sweep: re-queued the flush of %d groups with unclaimed jobs',
                    rows.length
                );
                this.observabilityRecorder.incrementCounter(
                    'outbox_unflushed_groups_reflushed',
                    rows.length
                );
            }
            return rows.length;
        } catch (err) {
            this.observabilityRecorder.incrementCounter(
                'outbox_unflushed_sweep_errors'
            );
            this.logger.error('outbox unflushed sweep failed', {err});
            return 0;
        }
    }

    private async sweepRepeatDueGroups(): Promise<void> {
        try {
            const result = await PostgresProvider.callMethod(
                'notifications.fn_delivery_group_repeat_due',
                {p_threshold_seconds: tuning.alert.repeatIntervalSec}
            );
            const rows = (result?.rows ?? []) as Array<{group_id: number}>;
            for (const {group_id} of rows) {
                await this.enqueueGroupFlush(group_id, new Date(), true);
            }
            if (rows.length > 0) {
                this.logger.info(
                    'alert-group repeat sweep flushed %d groups',
                    rows.length
                );
            }
        } catch (err) {
            this.observabilityRecorder.incrementCounter(
                'outbox_repeat_sweep_errors'
            );
            this.logger.error('alert-group repeat sweep failed', {err});
        }
    }

    private async flushNotificationDigests(
        options: {requireLeadership?: boolean} = {}
    ): Promise<void> {
        if (
            (options.requireLeadership ?? true) &&
            !this.leaderGate.isLeader(DIGEST_LEADER_NAME)
        ) {
            return;
        }
        if (!this.digestFlushHandler) {
            this.logger.warn('notification_digest_flush fired without handler');
            return;
        }
        await this.digestFlushHandler();
    }

    async stop(): Promise<void> {
        if (this.runner) {
            try {
                await this.runner.stop();
            } catch (err) {
                this.logger.error('OutboxWorker stop failed', {err});
            }
        }
        this.deliveryMetrics.stopDeliveryMetricsPolling();
        this.runner = null;
        if (this.outboxPool) {
            try {
                await this.outboxPool.end();
            } catch (error) {
                this.logger.error('OutboxWorker pool stop failed', {
                    err: error
                });
            }
            this.outboxPool = null;
        }
        this.logger.info('OutboxWorker stopped');
    }

    private async lookupPreviousProviderCode(
        organizationId: string,
        alertId: number | null,
        endpointId: number
    ): Promise<string | undefined> {
        if (alertId == null) return undefined;
        try {
            const res = await PostgresProvider.callMethod(
                'notifications.fn_delivery_last_success_for_alert',
                {
                    p_organization_id: organizationId,
                    p_alert_id: alertId,
                    p_endpoint_id: endpointId
                }
            );
            const row = res?.rows?.[0] as
                | {fn_delivery_last_success_for_alert?: string | null}
                | undefined;
            const code = row?.fn_delivery_last_success_for_alert;
            return typeof code === 'string' && code.length > 0
                ? code
                : undefined;
        } catch (err) {
            this.logger.warn(
                'lookupPreviousProviderCode failed (alert=%s endpoint=%d)',
                String(alertId),
                endpointId,
                {err}
            );
            return undefined;
        }
    }

    // Returns `null` on decrypt failure so the caller can decide whether to
    // proceed without secrets or fail the attempt. Empty-object successes
    // are still represented as `{}` (distinguishable from null).
    private decryptEndpointSecrets(
        endpointId: number,
        encryptedPayload: string
    ): Record<string, unknown> | null {
        try {
            const decoded = this.secretCrypto.decryptJsonSecret(
                encryptedPayload,
                {
                    additionalData: `integration_endpoint_secrets:endpoint:${endpointId}`
                }
            );
            return decoded && typeof decoded === 'object'
                ? (decoded as Record<string, unknown>)
                : {};
        } catch (err) {
            this.observabilityRecorder.incrementCounter(
                'outbox_secret_decrypt_errors'
            );
            this.logger.error(
                'secret decrypt failed for endpoint %d',
                endpointId,
                {
                    err
                }
            );
            return null;
        }
    }

    private async loadSecrets(
        endpointId: number
    ): Promise<Record<string, unknown>> {
        const result = await PostgresProvider.callMethod(
            'notifications.fn_channel_secret_get',
            {p_endpoint_id: endpointId}
        );
        const row = result?.rows?.[0] as
            | {encrypted_payload?: string; updated_at?: string | Date | null}
            | undefined;
        if (!row?.encrypted_payload) return {};

        const ts = row.updated_at;
        const updatedAtKey =
            ts == null
                ? ''
                : ts instanceof Date
                  ? ts.toISOString()
                  : String(ts);
        const cacheKey = `${endpointId}|${updatedAtKey}`;
        const cached = this.secretsCache.get(cacheKey);
        if (cached) return cached;

        const decoded = this.decryptEndpointSecrets(
            endpointId,
            row.encrypted_payload
        );
        if (decoded === null) {
            // A stored secret that won't decrypt must not silently degrade to
            // an unauthenticated send. Fail the attempt so it retries (and the
            // failure is never cached for the TTL window).
            throw new SecretsUnavailableError(endpointId);
        }
        this.secretsCache.set(cacheKey, decoded);
        return decoded;
    }

    __resetOutboxSecretsCacheForTests(): void {
        this.secretsCache.clear();
    }

    // Drop every cache entry for a given endpoint regardless of updated_at —
    // called by ChannelComponent on endpoint update/delete so secrets
    // rotated out are not kept in memory until natural TTL eviction.
    invalidateOutboxSecretsCache(endpointId: number): void {
        const prefix = `${endpointId}|`;
        for (const key of [...this.secretsCache.keys()]) {
            if (key.startsWith(prefix)) this.secretsCache.delete(key);
        }
    }

    private async buildDeliveryContext(
        job: ClaimedJob
    ): Promise<DeliveryContext> {
        const secrets = await this.loadSecrets(job.endpoint_id);
        let publicConfig: Record<string, unknown> = job.endpoint_config ?? {};
        if (job.provider === 'email_smtp') {
            publicConfig =
                await this.emailTemplateResolver.resolveEmailTemplateConfig(
                    publicConfig,
                    job.organization_id
                );
        }
        const previousSuccessfulProviderCode =
            await this.lookupPreviousProviderCode(
                job.organization_id,
                job.alert_id,
                job.endpoint_id
            );
        return {
            jobId: job.id,
            organizationId: job.organization_id,
            endpointId: job.endpoint_id,
            endpointName: job.endpoint_name,
            config: this.integrationConfig.mergeIntegrationConfig(
                job.provider,
                publicConfig,
                secrets
            ),
            ...(previousSuccessfulProviderCode
                ? {previousSuccessfulProviderCode}
                : {})
        };
    }

    // Honors the upstream's Retry-After window over graphile's backoff.
    private async scheduleRetryAfter(
        payload: DeliverySendPayload,
        helpers: JobHelpers,
        retryAfterSec: number
    ): Promise<void> {
        const runAt = computeRetryAfterRunAt({
            nowMs: Date.now(),
            retryAfterSec,
            jitterMs: tuning.delivery.retryJitterMs
        });
        const remainingAttempts = Math.max(
            1,
            helpers.job.max_attempts - (helpers.job.attempts + 1)
        );
        await helpers.addJob(TASK_SEND, payload, {
            runAt,
            maxAttempts: remainingAttempts
        });
        this.logger.info(
            'delivery_job %d throttled — rescheduled for %s (retryAfter=%ds, remainingAttempts=%d)',
            payload.deliveryJobId,
            runAt.toISOString(),
            retryAfterSec,
            remainingAttempts
        );
    }

    // Record attempt + notify. recordAttempt itself retries transient DB
    // errors; if every retry fails and the adapter already delivered
    // (succeeded), we swallow the throw here so graphile-worker doesn't
    // retry → no double-send. The job will be reclaimed by the claim-TTL
    // sweep if its DB state never caught up.
    private async finalizeAttempt(
        input: FinalizeInput
    ): Promise<RecordedAttempt | undefined> {
        const {job, result, finalAttempt} = input;
        const final = result.state === 'succeeded' || finalAttempt;
        let attempt: RecordedAttempt | undefined;
        try {
            attempt = await recordDeliveryAttempt({
                jobId: job.id,
                result,
                final
            });
        } catch (err) {
            this.observabilityRecorder.incrementCounter(
                'outbox_record_attempt_errors'
            );
            const succeeded = result.state === 'succeeded';
            this.logger[succeeded ? 'error' : 'warn'](
                'recordAttempt failed job=%d state=%s%s: %s',
                job.id,
                result.state,
                succeeded ? ' (suppressing retry to avoid double-send)' : '',
                formatError(err)
            );
            // Re-throwing would re-send; enqueue a record-only retry so the
            // 'succeeded' outcome lands without the reclaim cron mis-marking it.
            if (succeeded) await this.enqueueRecordReconcile(job, result);
        }
        try {
            emitDeliveryUpdated(
                job.organization_id,
                job.id,
                job.endpoint_id,
                attempt?.job_state ?? result.state
            );
        } catch (err) {
            this.logger.warn('emitDeliveryUpdated failed job=%d', job.id, {
                err
            });
        }
        if (attempt?.auto_disabled) {
            AlertEvents.emitEndpointAutoDisabled({
                organizationId: job.organization_id,
                endpointId: job.endpoint_id
            });
        }
        return attempt;
    }

    // Durable retry of a succeeded-but-unrecorded write. Record-only: the adapter
    // already delivered, so it only moves 'processing' to 'succeeded', never resends.
    private async enqueueRecordReconcile(
        job: ClaimedJob,
        result: DeliveryResult
    ): Promise<void> {
        if (!this.runner) {
            this.logger.error(
                'cannot reconcile succeeded job=%d — worker not running',
                job.id
            );
            return;
        }
        const payload: DeliveryRecordReconcilePayload = {
            deliveryJobId: job.id,
            organizationId: job.organization_id,
            endpointId: job.endpoint_id,
            httpStatus: result.httpStatus ?? null,
            providerCode: result.providerCode ?? null
        };
        try {
            await this.runner.addJob(TASK_RECORD_RECONCILE, payload, {
                maxAttempts: tuning.delivery.outboxRecordReconcileMaxAttempts
            });
        } catch (err) {
            // Enqueue itself failed (same DB). Loud: the row may strand and the
            // reclaim cron will mis-mark a real success as failed.
            this.observabilityRecorder.incrementCounter(
                'outbox_record_reconcile_enqueue_errors'
            );
            this.logger.error(
                'failed to enqueue record-reconcile job=%d',
                job.id,
                {
                    err
                }
            );
        }
    }

    // Route a failed-not-final result onto the right retry path. Returns
    // false if the caller should fall through to graphile-worker's backoff
    // by throwing.
    private async routeRetry(
        result: DeliveryResult,
        payload: DeliverySendPayload,
        helpers: JobHelpers
    ): Promise<boolean> {
        if (result.retryAfterSec && result.retryAfterSec > 0) {
            await this.scheduleRetryAfter(
                payload,
                helpers,
                result.retryAfterSec
            );
            return true;
        }
        return false;
    }

    // Quiet hours suppress delivery without consuming retry budget: release the
    // row to queued and schedule a FRESH job for when the window lifts, so a long
    // window can never exhaust graphile's attempts and orphan the notification.
    private async rescheduleAfterQuietHours(
        job: ClaimedJob,
        payload: DeliverySendPayload,
        helpers: JobHelpers
    ): Promise<void> {
        const resumeAt = await quietHoursResumeAt(job.endpoint_id);
        // Floor to a real minimum: a near-now or DST-ambiguous resume must not
        // spin (re-claim → still in quiet hours → reschedule) tighter than this.
        const earliest = Date.now() + tuning.delivery.rateRetryAfterSec * 1000;
        const runAt = new Date(Math.max(resumeAt?.getTime() ?? 0, earliest));
        // Schedule the future job BEFORE releasing: if the release then fails the
        // row stays 'processing' for the stranded-reclaim cron, never orphaned in
        // 'queued' with no worker pointing at it.
        await helpers.addJob(TASK_SEND, payload, {
            runAt,
            maxAttempts: helpers.job.max_attempts
        });
        await releaseJob(job.id);
        this.logger.info(
            'delivery_job %d in quiet hours — rescheduled for %s',
            job.id,
            runAt.toISOString()
        );
    }

    // Rate-limit deferral: like quiet hours, a throttle reschedules a FRESH job
    // without consuming a retry attempt — so a sustained limit (or a Redis outage
    // under fail-closed) defers the alert instead of dead-lettering it. Fresh job
    // scheduled BEFORE releasing so a release failure leaves the row in
    // 'processing' for the reclaim cron, never orphaned in 'queued'.
    private async deferDelivery(
        job: ClaimedJob,
        payload: DeliverySendPayload,
        helpers: JobHelpers,
        result: DeliveryResult
    ): Promise<void> {
        const retryAfterSec =
            result.retryAfterSec && result.retryAfterSec > 0
                ? result.retryAfterSec
                : tuning.delivery.rateRetryAfterSec;
        const runAt = computeRetryAfterRunAt({
            nowMs: Date.now(),
            retryAfterSec,
            jitterMs: tuning.delivery.retryJitterMs
        });
        await helpers.addJob(TASK_SEND, payload, {
            runAt,
            maxAttempts: helpers.job.max_attempts
        });
        await releaseJob(job.id);
        this.logger.info(
            'delivery_job %d deferred (%s) — rescheduled for %s',
            job.id,
            result.errorMessage ?? 'rate limited',
            runAt.toISOString()
        );
    }

    private async processSendJob({
        payload,
        finalAttempt,
        helpers
    }: ProcessJobInput): Promise<void> {
        const job = await claim(payload.deliveryJobId);
        if (!job) {
            this.logger.warn(
                'delivery_job %d missing or already claimed',
                payload.deliveryJobId
            );
            return;
        }
        try {
            await withOrganizationActivity(
                {organizationId: job.organization_id, kind: 'dispatch'},
                async () =>
                    runInTenantScope(job.organization_id, async () => {
                        if (await rejectIfEndpointUnavailable(job)) return;
                        if (job.in_quiet_hours) {
                            await this.rescheduleAfterQuietHours(
                                job,
                                payload,
                                helpers
                            );
                            return;
                        }
                        const adapter = this.adapters.getAdapter(job.provider);
                        if (!adapter) {
                            await markJobFailed(
                                job,
                                `No adapter registered for provider ${job.provider}`
                            );
                            return;
                        }
                        const result = await this.executeDeliveryAttempt({
                            job,
                            adapter,
                            message: payload.message
                        });
                        await this.handleDeliveryResult({
                            job,
                            result,
                            payload,
                            helpers,
                            finalAttempt
                        });
                    })
            );
        } catch (error) {
            if (
                error instanceof Error &&
                error.message === 'organization_deletion_fenced'
            )
                return;
            throw error;
        }
    }

    // Build the context, converting a secret-decrypt failure into a retryable
    // result so the adapter is never reached without the credential it needs.
    private async buildContextOrFail(
        job: ClaimedJob
    ): Promise<PreparedDelivery> {
        try {
            return {
                kind: 'deliver',
                context: await this.buildDeliveryContext(job)
            };
        } catch (err) {
            if (err instanceof SecretsUnavailableError) {
                return {
                    kind: 'short_circuit',
                    result: {state: 'failed', errorMessage: err.message}
                };
            }
            throw err;
        }
    }

    // Drop suppressed email recipients. When every one is suppressed the job is a
    // no-op success — not a failure that would retry and count toward auto-disable.
    private async applyEmailSuppressionNoOp(
        job: ClaimedJob,
        context: DeliveryContext
    ): Promise<PreparedDelivery> {
        const suppression = await applyEmailRecipientSuppressions(context);
        if (!suppression.allRecipientsSuppressed) {
            return {kind: 'deliver', context: suppression.context};
        }
        this.logger.info(
            'delivery_job %d — all %d recipient(s) suppressed; nothing to send',
            job.id,
            suppression.suppressedRecipients.length
        );
        return {
            kind: 'short_circuit',
            result: {state: 'succeeded', providerCode: null}
        };
    }

    // Builds the per-job context, applies email suppressions + rate limit, and
    // invokes the adapter. ANSWER-only — no DB writes or job state changes.
    private async executeDeliveryAttempt(args: {
        job: ClaimedJob;
        adapter: DeliveryAdapter;
        message: DeliveryPayload;
    }): Promise<DeliveryResult> {
        const built = await this.buildContextOrFail(args.job);
        if (built.kind === 'short_circuit') return built.result;
        const prepared =
            args.job.provider === 'email_smtp'
                ? await this.applyEmailSuppressionNoOp(args.job, built.context)
                : built;
        if (prepared.kind === 'short_circuit') return prepared.result;
        return (
            (await applyDeliveryRateLimit({
                context: prepared.context,
                provider: args.job.provider
            })) ??
            (await this.runAdapter({
                adapter: args.adapter,
                message: args.message,
                context: prepared.context
            }))
        );
    }

    // The rule's template wins; otherwise fall back to the endpoint's own
    // templateId. Resolved once per send through the shared cache.
    private async effectiveTemplate(call: AdapterCall) {
        if (call.message.template) return call.message.template;
        const id = endpointTemplateId(call.context.config);
        if (id == null) return standardResolvedMessageTemplate();
        return (
            (await this.messageTemplateResolver.resolveMessageTemplate(
                call.context.organizationId,
                id
            )) ?? standardResolvedMessageTemplate()
        );
    }

    private async runAdapter(call: AdapterCall): Promise<DeliveryResult> {
        try {
            // Render the applicable template once for this channel (single
            // authority); adapters read the rendered body off context.templateBody.
            const message = await withDeviceNotificationImage(
                call.message,
                this.devicesReads
            );
            const template = await this.effectiveTemplate({...call, message});
            const prepared = prepareTemplatedSend(
                message,
                call.adapter.provider,
                template
            );
            call.context.templateBody = prepared.templateBody;
            return await call.adapter.send(prepared.message, call.context);
        } catch (err) {
            return {state: 'failed', ...extractAdapterErrorFields(err)};
        }
    }

    // Decides whether to finalize or route a retry, then persists the attempt
    // row. Throws on retryable failures so graphile-worker reschedules.
    private async handleDeliveryResult(args: {
        job: ClaimedJob;
        result: DeliveryResult;
        payload: ProcessJobInput['payload'];
        helpers: JobHelpers;
        finalAttempt: boolean;
    }): Promise<void> {
        if (args.result.deferWithoutAttempt) {
            await this.deferDelivery(
                args.job,
                args.payload,
                args.helpers,
                args.result
            );
            return;
        }
        await this.recordRecipientAudit(
            args.job,
            args.payload.message,
            args.result
        );
        const failure = classifyDeliveryFailure(args.result);
        const shouldFinalize =
            args.finalAttempt ||
            (args.result.state === 'failed' && failure.kind === 'permanent');
        await this.finalizeAttempt({
            job: args.job,
            result: args.result,
            finalAttempt: shouldFinalize
        });
        if (args.result.state === 'failed' && !shouldFinalize) {
            if (await this.routeRetry(args.result, args.payload, args.helpers))
                return;
            throw new Error(args.result.errorMessage ?? 'delivery failed');
        }
    }

    // GDPR audit trail — recipient-hash keyed (migration 6534).
    private async recordRecipientAudit(
        job: ClaimedJob,
        message: DeliveryPayload,
        result: DeliveryResult
    ): Promise<void> {
        await this.safeRecordAudit(buildAuditRecord(job, message, result));
    }

    private async safeRecordAudit(
        record: ReturnType<typeof buildAuditRecord>
    ): Promise<void> {
        try {
            await this.auditRecorder.record(record);
        } catch (err) {
            this.logger.warn('delivery audit record failed (continuing)', {
                err
            });
        }
    }

    async __processSendJobForTests(
        input: Omit<ProcessJobInput, 'helpers'> & {
            helpers?: Partial<JobHelpers>;
        }
    ): Promise<void> {
        await this.processSendJob({
            payload: input.payload,
            finalAttempt: input.finalAttempt,
            helpers: (input.helpers ?? {}) as JobHelpers
        });
    }

    async __reclaimStrandedJobsForTests(): Promise<number> {
        return this.reclaimStrandedJobs({requireLeadership: false});
    }

    async __sweepUnflushedGroupsForTests(): Promise<number> {
        return this.sweepUnflushedGroups({requireLeadership: false});
    }

    // Inject a minimal runner so a test can observe enqueue() without a real
    // graphile-worker. Pass undefined to clear.
    __setRunnerForTests(fake: Pick<Runner, 'addJob'> | undefined): void {
        this.runner = (fake as Runner) ?? null;
    }

    // The real state-hold task, so an integration test can run it on a real
    // graphile-worker runner and prove enqueue → schedule → fire end to end.
    __stateHoldTaskListForTests(): TaskList {
        return this.scopeTasksToPayloadTenant({
            [TASK_STATE_HOLD]: this.runStateHoldTask.bind(this)
        });
    }

    __offlineFireTaskListForTests(): TaskList {
        return this.scopeTasksToPayloadTenant({
            [TASK_OFFLINE_FIRE]: this.runOfflineFireTask.bind(this)
        });
    }

    async __reconcileRecordForTests(
        payload: DeliveryRecordReconcilePayload
    ): Promise<void> {
        await reconcileRecord(payload);
    }

    async __flushNotificationDigestsForTests(): Promise<void> {
        await this.flushNotificationDigests({requireLeadership: false});
    }
}

// Decrypt failed for an endpoint that HAS a stored secret. Thrown so the
// attempt fails loudly and retries instead of falling through to an
// unauthenticated send with the missing credential.
class SecretsUnavailableError extends Error {
    constructor(endpointId: number) {
        super(`endpoint ${endpointId} secrets could not be decrypted`);
        this.name = 'SecretsUnavailableError';
    }
}
