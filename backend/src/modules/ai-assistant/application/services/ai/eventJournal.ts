import {DeviceConnectionFacade} from '@modules/device-connection/public/facade/deviceConnection.facade';
import {Injectable} from '@nestjs/common';
import {callMethod} from '@platform/database/PostgresProvider';
import {incrementCounter} from '@platform/observability/Observability';
import {getLogger} from '@platform/shared/services/logging/logger';

import {AI_ASSISTANT_METRIC} from '../../types/aiAssistantMetrics.types';
import {
    BATCH_WRITERS,
    errorMessage,
    groupByKind,
    JOURNAL_BATCH_MAX,
    JOURNAL_MAX_QUEUED,
    JOURNAL_MAX_WRITERS,
    journalQueueBound,
    queuedRowsOf,
    RETENTION_INTERVAL_MS
} from '../../utils/aiAssistantEventJournal.util';
import {createEventJournal} from './aiAssistantEventJournalStore.service';

import type {
    DeviceJournalObservation,
    ResourceJournalObservation
} from '../../../public/types/aiAssistant.types';
import type {
    BatchWriter,
    KindGroup,
    QueuedJournalRow,
    QueuedRowKind,
    RowOf
} from '../../types/aiAssistantEventJournal.types';

const JOURNAL_RETRY_MAX_MS = 30_000;
// Retry lost connection or busy database, not rejected input (SQLSTATE 08, 40, 53, 57)
const RETRYABLE_SQLSTATE = /^(08|40|53|57)/;

type BatchOutcome = 'written' | 'dropped' | 'retry' | 'refused';

/** The event journal writer: per-tenant queues, batch writers, retention. */
interface EventJournalRule {
    enqueueDeviceObservation(input: DeviceJournalObservation): boolean;
    enqueueResourceObservation(input: ResourceJournalObservation): boolean;
    flush(): Promise<void>;
    start(options?: {connectedDevices?: () => number}): void;
    stop(): Promise<void>;
    isEventJournalStarted(): boolean;
}

@Injectable()
export class EventJournal implements EventJournalRule {
    private readonly logger = getLogger('mcp-event-journal');

    public constructor(private readonly connection: DeviceConnectionFacade) {}

    // Input refused (P0001, 22023): write the batch row by row so only the bad row is lost
    private readonly INVALID_ROW_SQLSTATES = new Set(['22023', 'P0001']);
    private readonly eventJournal = createEventJournal();
    private retentionTimer: ReturnType<typeof setInterval> | undefined;
    private started = false;
    private activePrune: Promise<void> | undefined;
    private readonly queuedByOrganization = new Map<
        string,
        QueuedJournalRow[]
    >();
    private readonly writingOrganizations = new Set<string>();
    private queuedRows = 0;
    private writersScheduled = false;
    private retryBaseMs = 1_000;
    private connectedDevices: () => number = () => 0;
    private stopping = false;
    private wakeRetries: () => void = () => {};
    private retryWake = new Promise<void>((resolve) => {
        this.wakeRetries = resolve;
    });
    private drainIdle: Promise<void> = Promise.resolve();
    private resolveDrainIdle: (() => void) | undefined;

    // Queues one device row; never waits for the database. False when shed.
    public enqueueDeviceObservation(input: DeviceJournalObservation): boolean {
        return this.enqueueRow(input.organizationId, {
            kind: 'device',
            row: {
                ...input,
                fence:
                    input.fence ?? this.connection.deviceFence(input.deviceId)
            }
        });
    }

    // Queues one inventory or group lifecycle row; never waits for the database. False when shed.
    public enqueueResourceObservation(
        input: ResourceJournalObservation
    ): boolean {
        return this.enqueueRow(input.organizationId, {
            kind: 'resource',
            row: input
        });
    }

    private enqueueRow(
        organizationId: string,
        entry: QueuedJournalRow
    ): boolean {
        if (
            this.queuedRows >= JOURNAL_MAX_QUEUED &&
            this.queuedRows >= journalQueueBound(this.connectedDevices())
        ) {
            incrementCounter(AI_ASSISTANT_METRIC.mcpEventJournalCaptureShed);
            return false;
        }
        const queue = this.queuedByOrganization.get(organizationId);
        if (queue) queue.push(entry);
        else this.queuedByOrganization.set(organizationId, [entry]);
        this.queuedRows += 1;
        if (!this.resolveDrainIdle) {
            this.drainIdle = new Promise((resolve) => {
                this.resolveDrainIdle = resolve;
            });
        }
        if (!this.writersScheduled) {
            // Rows queued in the same tick go out together.
            this.writersScheduled = true;
            queueMicrotask(() => {
                this.writersScheduled = false;
                this.startWriters();
            });
        }
        return true;
    }

    private startWriters(): void {
        for (const organizationId of this.queuedByOrganization.keys()) {
            if (this.writingOrganizations.size >= JOURNAL_MAX_WRITERS) return;
            if (this.writingOrganizations.has(organizationId)) continue;
            this.writingOrganizations.add(organizationId);
            void this.writeTenant(organizationId);
        }
    }

    private async writeTenant(organizationId: string): Promise<void> {
        let attempt = 0;
        for (;;) {
            const queue = this.queuedByOrganization.get(organizationId);
            if (!queue || queue.length === 0) break;
            const batch = queue.splice(0, JOURNAL_BATCH_MAX);
            this.queuedRows -= batch.length;
            if (queue.length === 0)
                this.queuedByOrganization.delete(organizationId);
            const unwritten = await this.writeBatch(organizationId, batch);
            if (unwritten.length === 0) {
                attempt = 0;
                continue;
            }
            // Back to the front, so the tenant's order is kept.
            const rest = this.queuedByOrganization.get(organizationId) ?? [];
            this.queuedByOrganization.set(organizationId, [
                ...unwritten,
                ...rest
            ]);
            this.queuedRows += unwritten.length;
            incrementCounter(AI_ASSISTANT_METRIC.mcpEventJournalBatchRetried);
            attempt += 1;
            await Promise.race([
                new Promise((resolve) =>
                    setTimeout(
                        resolve,
                        Math.min(
                            this.retryBaseMs * 2 ** (attempt - 1),
                            JOURNAL_RETRY_MAX_MS
                        )
                    ).unref?.()
                ),
                this.retryWake
            ]);
        }
        this.writingOrganizations.delete(organizationId);
        this.startWriters();
        if (this.writingOrganizations.size === 0 && this.queuedRows === 0) {
            this.resolveDrainIdle?.();
            this.resolveDrainIdle = undefined;
        }
    }

    // Returns rows still to write on retry so written rows are never written twice
    private async writeBatch(
        organizationId: string,
        batch: QueuedJournalRow[]
    ): Promise<QueuedJournalRow[]> {
        const groups = groupByKind(batch);
        for (let i = 0; i < groups.length; i += 1) {
            const unwritten = await this.writeGroup(organizationId, groups[i]);
            if (unwritten.length > 0) {
                return [
                    ...unwritten,
                    ...groups.slice(i + 1).flatMap(queuedRowsOf)
                ];
            }
        }
        return [];
    }

    // Returns the rows still to write; empty when every row was written or dropped.
    private async writeGroup(
        organizationId: string,
        group: KindGroup
    ): Promise<QueuedJournalRow[]> {
        if (group.kind === 'device') {
            const outcome = await this.callBatchWriter(
                organizationId,
                BATCH_WRITERS.device,
                group.rows
            );
            return outcome === 'retry' ? queuedRowsOf(group) : [];
        }
        const outcome = await this.callBatchWriter(
            organizationId,
            BATCH_WRITERS.resource,
            group.rows
        );
        if (outcome === 'retry') return queuedRowsOf(group);
        if (outcome === 'refused') {
            return this.writeResourceRowsOneByOne(organizationId, group.rows);
        }
        return [];
    }

    private async callBatchWriter<K extends QueuedRowKind>(
        organizationId: string,
        writer: BatchWriter<K>,
        rows: RowOf<K>[]
    ): Promise<BatchOutcome> {
        try {
            const fenced = this.connection.fenceWrites()
                ? writer.fenced
                : undefined;
            if (!fenced) {
                await callMethod(
                    writer.method,
                    writer.params(organizationId, rows)
                );
                return 'written';
            }
            const result = (await callMethod(
                fenced.method,
                fenced.params(
                    organizationId,
                    rows,
                    this.connection.fenceParams()
                )
            )) as {rows?: Record<string, unknown>[]};
            this.connection.settleFencedWrite(
                'journal',
                this.connection.readFencedWrite(result.rows?.[0])
            );
            return 'written';
        } catch (error) {
            return this.handleBatchFailure(
                organizationId,
                writer,
                rows.length,
                error
            );
        }
    }

    private handleBatchFailure<K extends QueuedRowKind>(
        organizationId: string,
        writer: BatchWriter<K>,
        rowCount: number,
        error: unknown
    ): Exclude<BatchOutcome, 'written'> {
        const message = errorMessage(error);
        if (this.isTransientFailure(error)) {
            this.logger.warn(
                '%s event journal batch will be retried rows=%d org=%s err=%s',
                writer.label,
                rowCount,
                organizationId,
                message
            );
            return 'retry';
        }
        if (writer.writesRowByRowWhenRefused && this.isRefusedInput(error)) {
            this.logger.warn(
                '%s event journal batch refused, writing row by row rows=%d org=%s err=%s',
                writer.label,
                rowCount,
                organizationId,
                message
            );
            return 'refused';
        }
        incrementCounter(writer.droppedCounter, rowCount);
        this.logger.warn(
            '%s event journal batch failed rows=%d org=%s err=%s',
            writer.label,
            rowCount,
            organizationId,
            message
        );
        return 'dropped';
    }

    // Stops at a transient failure, returning the rest so written rows are not repeated
    private async writeResourceRowsOneByOne(
        organizationId: string,
        rows: ResourceJournalObservation[]
    ): Promise<QueuedJournalRow[]> {
        for (let i = 0; i < rows.length; i += 1) {
            if (
                (await this.writeResourceRow(organizationId, rows[i])) ===
                'retry'
            ) {
                return rows.slice(i).map((row) => ({kind: 'resource', row}));
            }
        }
        return [];
    }

    private async writeResourceRow(
        organizationId: string,
        row: ResourceJournalObservation
    ): Promise<'written' | 'dropped' | 'retry'> {
        try {
            await this.eventJournal.recordResourceObservation(row);
            return 'written';
        } catch (error) {
            if (this.isTransientFailure(error)) {
                this.logger.warn(
                    'resource event journal row will be retried org=%s err=%s',
                    organizationId,
                    errorMessage(error)
                );
                return 'retry';
            }
            incrementCounter(
                AI_ASSISTANT_METRIC.mcpEventJournalResourceCaptureDropped
            );
            this.logger.warn(
                'resource event journal capture failed event=%s kind=%s resource=%s org=%s err=%s',
                row.eventType,
                row.resourceKind,
                row.resourceId,
                organizationId,
                errorMessage(error)
            );
            return 'dropped';
        }
    }

    // A lost connection or a busy database; a local input error is never retried.
    private isTransientFailure(error: unknown): boolean {
        if (this.stopping || error instanceof TypeError) return false;
        const code = (error as {code?: unknown})?.code;
        return typeof code !== 'string' || RETRYABLE_SQLSTATE.test(code);
    }

    private isRefusedInput(error: unknown): boolean {
        const code = (error as {code?: unknown})?.code;
        return typeof code === 'string' && this.INVALID_ROW_SQLSTATES.has(code);
    }

    public setJournalRetryDelayForTests(ms: number | undefined): void {
        this.retryBaseMs = ms ?? 1_000;
    }

    // Resolves once every queued row has been written or dropped.
    public flush(): Promise<void> {
        return this.resolveDrainIdle ? this.drainIdle : Promise.resolve();
    }

    private async pruneBestEffort(): Promise<void> {
        try {
            await this.eventJournal.prune();
        } catch (error) {
            incrementCounter(AI_ASSISTANT_METRIC.mcpEventJournalPruneErrors);
            this.logger.warn(
                'event journal retention failed: %s',
                error instanceof Error ? error.message : String(error)
            );
        }
    }

    private schedulePrune(): Promise<void> {
        if (this.activePrune) return this.activePrune;
        this.activePrune = this.pruneBestEffort().finally(() => {
            this.activePrune = undefined;
        });
        return this.activePrune;
    }

    public start(options: {connectedDevices?: () => number} = {}): void {
        this.started = true;
        if (options.connectedDevices)
            this.connectedDevices = options.connectedDevices;
        if (this.retentionTimer) return;
        void this.schedulePrune();
        this.retentionTimer = setInterval(
            () => void this.schedulePrune(),
            RETENTION_INTERVAL_MS
        );
        this.retentionTimer.unref?.();
    }

    public async stop(): Promise<void> {
        this.started = false;
        // Retries stop: rows still failing at shutdown are dropped and counted.
        this.stopping = true;
        this.wakeRetries();
        if (this.retentionTimer) {
            clearInterval(this.retentionTimer);
            this.retentionTimer = undefined;
        }
        await Promise.allSettled([
            ...(this.activePrune ? [this.activePrune] : []),
            this.flush()
        ]);
        this.stopping = false;
        this.retryWake = new Promise<void>((resolve) => {
            this.wakeRetries = resolve;
        });
    }

    public isEventJournalStarted(): boolean {
        return this.started;
    }
}
