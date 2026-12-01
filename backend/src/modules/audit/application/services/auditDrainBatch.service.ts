// One drain batch: parse, drop over-delivered poison, write to Postgres, ack.
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import {incrementCounter} from '@platform/observability/Observability';
import {getLogger} from '@platform/shared/services/logging/logger';
import {sleep} from '@platform/shared/services/sleep';
import {formatError} from '@platform/shared/utils/formatError';

import {AUDIT_METRIC} from '../types/auditMetrics.types';
import {entryToBatchRow} from '../utils/auditBatchRow.util';
import {writeAuditRow, writeAuditRowBatch} from './auditRowWriter.service';

import type {RedisStream, StreamEntry} from '@platform/redis/RedisStream';
import type {AuditLogEntry} from '../../public/types/audit.types';
export const GROUP = 'audit-drainer';

interface ParsedEntry {
    id: string;
    entry: AuditLogEntry;
}

interface ParseResult {
    parsed: ParsedEntry[];
    poisonIds: string[];
}

async function writeBatch(parsed: ParsedEntry[]): Promise<void> {
    if (parsed.length === 0) return;
    await writeAuditRowBatch(
        parsed.map((p) =>
            entryToBatchRow(
                p.entry,
                tuning.audit.maxParamsChars,
                tuning.audit.persistedErrorMessageMaxChars
            )
        )
    );
}

interface PerRowResult {
    succeeded: string[];
    failedRows: string[];
}

interface WriteResult {
    writtenIds: string[];
    failedIds: string[];
}

/** What AuditDrainBatchService offers its takers. */
interface AuditDrainBatchContract
    extends Pick<AuditDrainBatchService, 'processBatch'> {}

@Injectable()
export class AuditDrainBatchService implements AuditDrainBatchContract {
    private readonly logger = getLogger('audit-drainer');

    private parseEntries(entries: StreamEntry[]): ParseResult {
        const parsed: ParsedEntry[] = [];
        const poisonIds: string[] = [];
        for (const entry of entries) {
            try {
                parsed.push({
                    id: entry.id,
                    entry: JSON.parse(entry.fields.entry) as AuditLogEntry
                });
            } catch (err) {
                incrementCounter(AUDIT_METRIC.overflowPoison);
                this.logger.error('audit overflow poison id=%s', entry.id, {
                    err
                });
                poisonIds.push(entry.id);
            }
        }
        return {parsed, poisonIds};
    }

    private async writePerRow(parsed: ParsedEntry[]): Promise<PerRowResult> {
        const succeeded: string[] = [];
        const failedRows: string[] = [];
        for (const {id, entry} of parsed) {
            const row = entryToBatchRow(
                entry,
                tuning.audit.maxParamsChars,
                tuning.audit.persistedErrorMessageMaxChars
            );
            try {
                await writeAuditRow(row);
                succeeded.push(id);
                incrementCounter(AUDIT_METRIC.overflowDrained);
            } catch (err) {
                failedRows.push(id);
                incrementCounter(AUDIT_METRIC.overflowDrainErrors);
                this.logger.warn('audit drain row failed id=%s', id, {err});
            }
        }
        return {succeeded, failedRows};
    }

    // Ack errors are surfaced + counted; ack failure means autoclaim re-delivers
    // the rows next cycle. Delivery is at-least-once: audit_log has no dedupe key,
    // so a redelivered batch can write duplicate rows (forensic over-count, never
    // loss) — acceptable for an append-only audit trail.
    private async ackOrLog(stream: RedisStream, ids: string[]): Promise<void> {
        if (ids.length === 0) return;
        try {
            await stream.ackAndDelete(GROUP, ids);
            incrementCounter(
                AUDIT_METRIC.overflowEntriesDeletedTotal,
                ids.length
            );
        } catch (err) {
            incrementCounter(AUDIT_METRIC.overflowAckErrors);
            this.logger.error(
                'audit_overflow ack failed count=%d: %s — entries will be redelivered via autoclaim',
                ids.length,
                formatError(err)
            );
        }
    }

    private async pendingDeliveryCounts(
        stream: RedisStream,
        parsed: ParsedEntry[]
    ): Promise<Map<string, number>> {
        const ids = parsed.map((p) => p.id);
        try {
            return await stream.pendingDeliveryCounts(GROUP, ids);
        } catch (err) {
            // Fail open on XPENDING glitch — PG attempt still proceeds.
            this.logger.warn('audit drain pendingDeliveryCounts failed', {err});
            return new Map();
        }
    }

    // Drop entries PG keeps rejecting so they don't loop via autoclaim.
    private async dropOverDelivered(
        stream: RedisStream,
        parsed: ParsedEntry[]
    ): Promise<ParsedEntry[]> {
        const deliveryCounts = await this.pendingDeliveryCounts(stream, parsed);
        const cap = tuning.audit.drainerPoisonDeliveries;
        const live: ParsedEntry[] = [];
        const drop: string[] = [];
        for (const entry of parsed) {
            // Redis increments delivery-count on the FIRST delivery, so cap=N
            // means "allow N deliveries total" (drop on the N+1-th).
            const deliveries = deliveryCounts.get(entry.id) ?? 0;
            if (deliveries > cap) {
                drop.push(entry.id);
                this.logger.error(
                    'audit drain: dropping poison entry id=%s (delivered %d times > %d cap): %s',
                    entry.id,
                    deliveries,
                    cap,
                    JSON.stringify(entry.entry).slice(0, 500)
                );
            } else {
                live.push(entry);
            }
        }
        if (drop.length > 0) {
            incrementCounter(AUDIT_METRIC.overflowPoisonDropped, drop.length);
            await this.ackOrLog(stream, drop);
        }
        return live;
    }

    private async writeLive(live: ParsedEntry[]): Promise<WriteResult> {
        let writtenIds: string[];
        let failedIds: string[];
        try {
            await writeBatch(live);
            writtenIds = live.map((p) => p.id);
            failedIds = [];
            incrementCounter(AUDIT_METRIC.overflowDrained, live.length);
        } catch (batchErr) {
            incrementCounter(AUDIT_METRIC.overflowPerRowFallbacks);
            this.logger.warn(
                'audit batch insert failed (%d rows); falling back to per-row',
                live.length,
                {err: batchErr}
            );
            const result = await this.writePerRow(live);
            writtenIds = result.succeeded;
            failedIds = result.failedRows;
        }
        return {writtenIds, failedIds};
    }

    public async processBatch(
        stream: RedisStream,
        entries: StreamEntry[]
    ): Promise<void> {
        const {parsed, poisonIds} = this.parseEntries(entries);
        // Poison rows ack'd separately from PG successes.
        await this.ackOrLog(stream, poisonIds);

        if (parsed.length === 0) return;

        const live = await this.dropOverDelivered(stream, parsed);

        if (live.length === 0) return;

        const {writtenIds, failedIds} = await this.writeLive(live);

        await this.ackOrLog(stream, writtenIds);
        if (failedIds.length > 0) await sleep(tuning.audit.drainerRetryMs);
    }
}
