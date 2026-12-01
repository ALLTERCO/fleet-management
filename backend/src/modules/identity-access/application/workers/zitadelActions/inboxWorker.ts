import {Injectable} from '@nestjs/common';

import {envInt} from '../../../../../platform/config/envReader';
import * as PostgresProvider from '../../../../../platform/database/PostgresProvider';
import {ObservabilityRecorder} from '../../../../../platform/observability/services/observabilityRecorder.service';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {formatError} from '../../../../../platform/shared/utils/formatError';
import {
    type LeaderPollHandle,
    LeaderPollWorker
} from '../../../../../platform/shared/workers/leaderPollWorker';
import {GrantRemovedHandler} from '../../services/zitadelActions/grantRemoved';
import {ZitadelActionInboxMetrics} from '../../services/zitadelActions/inboxMetrics';
import {UserRemovedHandler} from '../../services/zitadelActions/userRemoved';

import type {ZitadelActionName} from '../../services/zitadelActions/inbox';

const LEADER_NAME = 'zitadel-action-inbox';

interface InboxRow {
    event_key: string;
    action: ZitadelActionName;
    user_id: string;
    payload: unknown;
    source_ip: string | null;
    attempts: number;
}

type ActionProcessor = (row: InboxRow) => Promise<void>;

/** Background work with a start and a stop, as the app boot drives it. */
export interface ZitadelActionInboxWorkerBackgroundWork {
    start(): Promise<void>;
    stop(): void;
}

/** Runs the queued Zitadel callbacks on the leader; the app boot starts and stops it. */
@Injectable()
export class ZitadelActionInboxWorker
    implements ZitadelActionInboxWorkerBackgroundWork
{
    private readonly logger = getLogger('zitadel-action-inbox');
    private readonly worker: LeaderPollHandle;

    constructor(
        private readonly metrics: ZitadelActionInboxMetrics,
        private readonly grantRemoved: GrantRemovedHandler,
        private readonly userRemoved: UserRemovedHandler,
        private readonly leaderPollWorker: LeaderPollWorker,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {
        this.worker = this.leaderPollWorker.createLeaderPollWorker({
            leaderName: LEADER_NAME,
            logger: this.logger,
            pollIntervalMs: () => this.pollIntervalMs(),
            idlePollMaxMs: () => this.idlePollMaxMs(),
            tick: () => this.tick(),
            reclaim: {run: () => this.maintainInbox(), intervalMs: 60_000}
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

    public async __runCycleForTests(
        processor: (event: {
            eventKey: string;
            action: ZitadelActionName;
            userId: string;
            payload: unknown;
        }) => Promise<void>
    ): Promise<void> {
        const rows = await this.claimDue();
        await this.processBounded(rows, (row) =>
            processor({
                eventKey: row.event_key,
                action: row.action,
                userId: row.user_id,
                payload: row.payload
            })
        );
        await this.refreshSnapshot();
    }

    private pollIntervalMs(): number {
        return envInt('FM_ZITADEL_ACTION_POLL_INTERVAL_MS', 250, 50);
    }

    private idlePollMaxMs(): number {
        return envInt('FM_ZITADEL_ACTION_IDLE_POLL_MAX_MS', 2_000, 50);
    }

    private async claimDue(): Promise<InboxRow[]> {
        const limit = envInt('FM_ZITADEL_ACTION_BATCH_SIZE', 16, 1);
        return PostgresProvider.queryRows<InboxRow>(
            `UPDATE organization.zitadel_action_inbox inbox
            SET status = 'in_progress', claimed_at = now()
           FROM (
               SELECT event_key
                 FROM organization.zitadel_action_inbox
                WHERE status = 'queued' AND available_at <= now()
                ORDER BY received_at, event_key
                LIMIT $1
                FOR UPDATE SKIP LOCKED
           ) due
          WHERE inbox.event_key = due.event_key
      RETURNING inbox.event_key, inbox.action, inbox.user_id, inbox.payload,
                inbox.source_ip, inbox.attempts`,
            [limit]
        );
    }

    private async markDone(row: InboxRow): Promise<void> {
        await PostgresProvider.queryRows(
            `UPDATE organization.zitadel_action_inbox
            SET status = 'done', processed_at = now(), claimed_at = NULL,
                last_error = NULL
          WHERE event_key = $1`,
            [row.event_key]
        );
        this.metrics.updateSnapshot({
            lastSuccessTimestampSeconds: Date.now() / 1000
        });
        this.observabilityRecorder.incrementLabeledCounter(
            'zitadel_webhook_processed_total',
            {
                action: row.action
            }
        );
    }

    private retryDelayMs(attempts: number): number {
        const base = envInt('FM_ZITADEL_ACTION_RETRY_BASE_MS', 1_000, 100);
        const cap = envInt('FM_ZITADEL_ACTION_RETRY_CAP_MS', 300_000, 1_000);
        return Math.min(cap, base * 2 ** Math.min(attempts, 16));
    }

    private async markRetry(row: InboxRow, err: unknown): Promise<void> {
        const message = formatError(err).slice(0, 2_000);
        await PostgresProvider.queryRows(
            `UPDATE organization.zitadel_action_inbox
            SET status = 'queued',
                attempts = attempts + 1,
                available_at = now() + ($1 || ' ms')::interval,
                claimed_at = NULL,
                last_error = $2
          WHERE event_key = $3`,
            [this.retryDelayMs(row.attempts + 1), message, row.event_key]
        );
        this.observabilityRecorder.incrementLabeledCounter(
            'zitadel_webhook_processing_failures_total',
            {action: row.action}
        );
        this.logger.warn(
            'Zitadel callback failed action=%s user=%s attempt=%d: %s',
            row.action,
            row.user_id,
            row.attempts + 1,
            message
        );
    }

    private async processAction(row: InboxRow): Promise<void> {
        if (row.action === 'user.removed') {
            await this.userRemoved.processUserRemoved(
                row.user_id,
                row.payload,
                row.source_ip ?? undefined
            );
        } else {
            await this.grantRemoved.processGrantRemoved(
                row.user_id,
                row.source_ip ?? undefined,
                row.payload
            );
        }
    }

    private async processRowWith(
        row: InboxRow,
        processor: ActionProcessor
    ): Promise<void> {
        try {
            await processor(row);
            await this.markDone(row);
        } catch (err) {
            await this.markRetry(row, err);
        }
    }

    private async processBounded(
        rows: InboxRow[],
        processor: ActionProcessor = (row) => this.processAction(row)
    ): Promise<void> {
        const concurrency = Math.min(
            envInt('FM_ZITADEL_ACTION_CONCURRENCY', 2, 1),
            rows.length
        );
        let next = 0;
        const run = async (): Promise<void> => {
            while (next < rows.length) {
                const row = rows[next++];
                if (!row) return;
                await this.processRowWith(row, processor);
            }
        };
        await Promise.all(Array.from({length: concurrency}, () => run()));
    }

    private async refreshSnapshot(): Promise<void> {
        const rows = await PostgresProvider.queryRows<{
            queued: number;
            in_progress: number;
            oldest_age_seconds: number;
            oldest_erasure_age_seconds: number;
        }>(
            `SELECT
             count(*) FILTER (WHERE status = 'queued')::INT AS queued,
             count(*) FILTER (WHERE status = 'in_progress')::INT AS in_progress,
             COALESCE(EXTRACT(EPOCH FROM
                 (now() - min(received_at) FILTER (WHERE status = 'queued'))
             ), 0)::DOUBLE PRECISION AS oldest_age_seconds,
             COALESCE(EXTRACT(EPOCH FROM
                 (now() - min(received_at) FILTER (
                     WHERE status = 'queued' AND action = 'user.removed'
                 ))
             ), 0)::DOUBLE PRECISION AS oldest_erasure_age_seconds
           FROM organization.zitadel_action_inbox`
        );
        const row = rows[0];
        this.metrics.updateSnapshot({
            queued: Number(row?.queued ?? 0),
            inProgress: Number(row?.in_progress ?? 0),
            oldestQueuedAgeSeconds: Number(row?.oldest_age_seconds ?? 0)
        });
        // A growing age means erasures wait longer than the privacy promise allows.
        this.observabilityRecorder.setGauge(
            'user_erasure_queue_age_seconds',
            Number(row?.oldest_erasure_age_seconds ?? 0)
        );
    }

    private async maintainInbox(): Promise<void> {
        const staleMs = envInt('FM_ZITADEL_ACTION_STALE_MS', 300_000, 30_000);
        const doneRetentionHours = envInt(
            'FM_ZITADEL_ACTION_DONE_RETENTION_HOURS',
            24,
            1
        );
        await PostgresProvider.queryRows(
            `UPDATE organization.zitadel_action_inbox
            SET status = 'queued', claimed_at = NULL, available_at = now()
          WHERE status = 'in_progress'
            AND claimed_at < now() - ($1 || ' ms')::interval`,
            [staleMs]
        );
        await PostgresProvider.queryRows(
            `DELETE FROM organization.zitadel_action_inbox
          WHERE status = 'done'
            AND processed_at < now() - ($1 || ' hours')::interval`,
            [doneRetentionHours]
        );
    }

    private async tick(): Promise<number> {
        const rows = await this.claimDue();
        await this.processBounded(rows);
        await this.refreshSnapshot();
        return rows.length;
    }
}
