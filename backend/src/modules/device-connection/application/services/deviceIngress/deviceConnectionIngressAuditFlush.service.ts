// Failed insert re-enqueues the batch; idempotent inserts make a double flush harmless

import {Injectable} from '@nestjs/common';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {isolatePoisonRows} from '@platform/shared/services/isolatePoisonRows';
import {getLogger} from '@platform/shared/services/logging/logger';
import {isTransientDatabaseError} from '@platform/shared/services/postgresErrorClass';

import {CONN_METRIC} from '../../types/deviceConnectionMetrics.types';
import {
    drainIngressAudit,
    persistIngressAudit,
    requeueIngressAuditToList
} from './ingressAuditBuffer';

import type {IngressAuditEvent} from '../../types/deviceIngress/deviceConnectionIngressAuditBuffer.types';

// One bulk INSERT stays a single round-trip at this batch size.
const FLUSH_BATCH = 500;
// Drop a row after this many tries when failure is neither outage nor bad value
const MAX_UNCLASSIFIED_ATTEMPTS = 10;

type AuditInsert = (records: IngressAuditEvent[]) => Promise<void>;

/** One flush of the ingress-audit buffer into Postgres, as the worker runs it. */
interface IngressAuditFlush {
    flushIngressAudit(insertRows?: AuditInsert): Promise<number>;
}

@Injectable()
export class DeviceConnectionIngressAuditFlushService
    implements IngressAuditFlush
{
    private readonly logger = getLogger('ingress-audit-flush');

    constructor(
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    public async flushIngressAudit(
        insertRows: AuditInsert = persistIngressAudit
    ): Promise<number> {
        let total = 0;
        for (;;) {
            const events = await drainIngressAudit(
                FLUSH_BATCH,
                this.observabilityRecorder
            );
            if (events.length === 0) break;
            const outcome = await isolatePoisonRows(events, async (chunk) =>
                insertRows([...chunk])
            );
            for (const {row, error} of outcome.poison) {
                this.observabilityRecorder.incrementCounter(
                    CONN_METRIC.ingressAuditPoison
                );
                this.logger.error(
                    'ingress-audit row %s dropped, database refuses it',
                    row.id,
                    {err: error}
                );
            }
            total += outcome.written;
            if (outcome.retry.length > 0) {
                await this.requeueFailed(outcome.retry, outcome.retryError);
                break;
            }
            this.observabilityRecorder.incrementCounter(
                CONN_METRIC.ingressAuditFlushedTotal
            );
            if (events.length < FLUSH_BATCH) break;
        }
        return total;
    }

    // The drain already removed these from Redis; re-queue so a DB outage drops no audit rows
    private async requeueFailed(
        rows: IngressAuditEvent[],
        error: unknown
    ): Promise<void> {
        this.observabilityRecorder.incrementCounter(
            CONN_METRIC.ingressAuditFlushRequeued
        );
        const outage = isTransientDatabaseError(error);
        for (const row of rows) {
            const attempts = (row.attempts ?? 0) + (outage ? 0 : 1);
            if (attempts > MAX_UNCLASSIFIED_ATTEMPTS) {
                this.observabilityRecorder.incrementCounter(
                    CONN_METRIC.ingressAuditPoison
                );
                this.logger.error(
                    'ingress-audit row %s dropped after retries',
                    row.id
                );
                continue;
            }
            await requeueIngressAuditToList({...row, attempts});
        }
        this.logger.error(
            'ingress-audit flush failed, requeued %d',
            rows.length,
            {
                err: error
            }
        );
    }
}
