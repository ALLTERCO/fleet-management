import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import {
    incrementCounter,
    isDbWritesDisabled,
    recordDbTiming
} from '@platform/observability/Observability';
import {BoundedQueue} from '@platform/shared/boundedQueue';
import {getLogger} from '@platform/shared/services/logging/logger';
import {runInLogScope} from '@platform/shared/services/logScope';

import {AUDIT_METRIC} from '../types/auditMetrics.types';
import {entryToBatchRow} from '../utils/auditBatchRow.util';
import {attachLogicalDeviceRefs} from '../utils/auditEventBuilders.util';
import {writeAuditRow, writeAuditRowBatch} from './auditRowWriter.service';

import type {AuditLogEntry} from '../../public/types/audit.types';
import type {AuditDeviceLookup, AuditLogQueue} from '../types/audit.interfaces';
import type {AuditSpillHook} from '../types/auditSpill.types';

interface QueuedAuditEntry extends AuditLogEntry {
    /** Internal — never set by external callers. */
    _retryCount?: number;
}

interface ExhaustedAuditEntry {
    entry: QueuedAuditEntry;
    err: unknown;
}

function recordRowFailure(
    entry: QueuedAuditEntry,
    err: unknown,
    failed: QueuedAuditEntry[],
    exhausted: ExhaustedAuditEntry[]
): void {
    incrementCounter(AUDIT_METRIC.writeErrors);
    const attempts = (entry._retryCount ?? 0) + 1;
    if (attempts >= tuning.audit.maxRetries) {
        exhausted.push({entry, err});
        return;
    }
    failed.push({...entry, _retryCount: attempts});
}

/** The audit queue: one instance per process, shared by Nest and the module functions. */
@Injectable()
export class AuditLog implements AuditLogQueue {
    private readonly logger = getLogger('audit');
    private spillHook: AuditSpillHook | undefined;
    // Lazy: queueHardMax is read on first use, so tests that reload tuning see it.
    private queueInstance: BoundedQueue<QueuedAuditEntry> | null = null;
    private inFlightFlush: Promise<void> | null = null;
    // Armed via startFlushTimer() at boot so that importing this module is
    // side-effect-free (tests, scripts, generators).
    private flushTimer: ReturnType<typeof setInterval> | null = null;
    private deviceLookup: AuditDeviceLookup | undefined;

    public setSpillHook(hook: AuditSpillHook | undefined): void {
        this.spillHook = hook;
    }

    public startFlushTimer(): void {
        if (this.flushTimer) return;
        this.flushTimer = setInterval(
            () => this.flushQueue(),
            tuning.audit.flushIntervalMs
        );
        this.flushTimer.unref?.();
    }

    public stopFlushTimer(): void {
        if (!this.flushTimer) return;
        clearInterval(this.flushTimer);
        this.flushTimer = null;
    }

    public isFlushTimerRunning(): boolean {
        return this.flushTimer !== null;
    }

    public async log(entry: AuditLogEntry): Promise<number | null> {
        this.recordUnarmedLogIfAny();
        incrementCounter(AUDIT_METRIC.entries);
        // Stamp NOW() if caller didn't — preserves event time across spill/drain.
        const owned = this.withDeviceRefs(entry);
        const stamped: AuditLogEntry = owned.ts
            ? owned
            : {...owned, ts: new Date().toISOString()};
        const queue = this.queue();
        queue.push(stamped);

        // The batch holds every tenant's entries: its lines are the platform's,
        // not those of the request that filled the queue.
        if (queue.size >= tuning.audit.queueMax && !this.inFlightFlush) {
            runInLogScope(null, () => {
                void this.flushQueue().catch((err) =>
                    this.logger.error('audit flush failed', {err})
                );
            });
        }

        return null;
    }

    public async flush(): Promise<void> {
        do {
            await this.flushQueue();
        } while (this.queue().size > 0);
    }

    public queueLength(): number {
        return this.queue().size;
    }

    public connectDeviceLookup(lookup: AuditDeviceLookup | undefined): void {
        this.deviceLookup = lookup;
    }

    public findDevice(shellyId: string): ReturnType<AuditDeviceLookup> {
        return this.deviceLookup?.(shellyId);
    }

    public withDeviceRefs(entry: AuditLogEntry): AuditLogEntry {
        return attachLogicalDeviceRefs(entry, this.deviceLookup);
    }

    // Hard cap evicts oldest into Redis Streams DLQ — drained back to PG by AuditDrainerWorker.
    private queue(): BoundedQueue<QueuedAuditEntry> {
        if (this.queueInstance) return this.queueInstance;
        this.queueInstance = new BoundedQueue<QueuedAuditEntry>({
            maxSize: tuning.audit.queueHardMax,
            overflow: 'drop-oldest',
            onDrop: (
                _reason: 'oldest' | 'newest',
                dropped: QueuedAuditEntry
            ): void => {
                incrementCounter(AUDIT_METRIC.evictedOldest);
                this.spillHook?.(dropped);
            }
        });
        return this.queueInstance;
    }

    // Non-zero `audit_log_unarmed_calls` on a live FM means main() never armed
    // the flush timer; counter only, so tests stay quiet.
    private recordUnarmedLogIfAny(): void {
        if (this.flushTimer) return;
        incrementCounter(AUDIT_METRIC.logUnarmedCalls);
    }

    // Spent retries go to the overflow stream for AuditDrainerWorker; dropped only if that fails.
    private async spillExhaustedEntry(
        exhausted: ExhaustedAuditEntry
    ): Promise<boolean> {
        if (!this.spillHook) return this.dropExhaustedEntry(exhausted);
        const {_retryCount: _spent, ...entry} = exhausted.entry;
        try {
            const outcome = this.spillHook(entry);
            // A fire-and-forget hook owns its own failure accounting.
            if (!(outcome instanceof Promise) || (await outcome)) return true;
        } catch (spillErr) {
            this.logger.error('audit spill hook failed', {err: spillErr});
        }
        return this.dropExhaustedEntry(exhausted);
    }

    private dropExhaustedEntry({entry, err}: ExhaustedAuditEntry): false {
        this.logger.error(
            'Dropping audit entry after %d failed attempts (eventType=%s method=%s)',
            tuning.audit.maxRetries,
            entry.eventType,
            entry.method ?? '',
            {err}
        );
        incrementCounter(AUDIT_METRIC.writeDropped);
        return false;
    }

    // Slow-path fallback when the batch insert fails. Each entry runs through
    // the legacy single-row fn so one poison entry cannot kill its 99 siblings.
    private async flushPerRow(
        entries: QueuedAuditEntry[],
        failed: QueuedAuditEntry[]
    ): Promise<void> {
        incrementCounter(AUDIT_METRIC.perRowFallbacks);
        let succeeded = 0;
        const exhausted: ExhaustedAuditEntry[] = [];
        for (const entry of entries) {
            const row = entryToBatchRow(
                entry,
                tuning.audit.maxParamsChars,
                tuning.audit.persistedErrorMessageMaxChars
            );
            try {
                await writeAuditRow(row);
                succeeded++;
            } catch (err) {
                recordRowFailure(entry, err, failed, exhausted);
            }
        }
        const spilled = (
            await Promise.all(
                exhausted.map((item) => this.spillExhaustedEntry(item))
            )
        ).filter(Boolean).length;
        if (succeeded > 0 || failed.length > 0 || exhausted.length > 0) {
            this.logger.warn(
                'Audit per-row fallback: %d succeeded, %d requeued, %d spilled, %d dropped',
                succeeded,
                failed.length,
                spilled,
                exhausted.length - spilled
            );
        }
    }

    private async flushQueueOnce(): Promise<void> {
        const queue = this.queue();
        if (queue.size === 0) return;

        if (isDbWritesDisabled()) {
            // Hold queue until writes re-enable. BoundedQueue caps memory.
            incrementCounter(AUDIT_METRIC.flushesSkipped);
            return;
        }

        incrementCounter(AUDIT_METRIC.flushes);
        const entriesToWrite = queue.drain();
        const failed: QueuedAuditEntry[] = [];

        const auditFlushStart = performance.now();
        try {
            await writeAuditRowBatch(
                entriesToWrite.map((e) =>
                    entryToBatchRow(
                        e,
                        tuning.audit.maxParamsChars,
                        tuning.audit.persistedErrorMessageMaxChars
                    )
                )
            );
        } catch (_batchErr) {
            // Batch failed as a unit — drop into per-row mode to isolate the poison.
            await this.flushPerRow(entriesToWrite, failed);
        } finally {
            recordDbTiming('audit_flush', performance.now() - auditFlushStart);
            for (const f of failed) this.queue().push(f);
        }
    }

    private flushQueue(): Promise<void> {
        if (this.inFlightFlush) return this.inFlightFlush;
        this.inFlightFlush = this.flushQueueOnce().finally(() => {
            this.inFlightFlush = null;
        });
        return this.inFlightFlush;
    }
}
