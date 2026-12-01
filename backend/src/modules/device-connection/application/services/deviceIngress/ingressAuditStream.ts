// Rows stay pending in a Redis stream until acked; a list pop lost the batch on crash

import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {
    type StreamDrain,
    StreamDrainer
} from '@platform/redis/services/redisStreamDrainer.service';
import {blockingStream, commandStream} from '@platform/redis/streamClients';
import {getInstanceId} from '@platform/redis/utils/redisInstanceId.util';
import {isolatePoisonRows} from '@platform/shared/services/isolatePoisonRows';
import {getLogger} from '@platform/shared/services/logging/logger';
import {withTimeout} from '@platform/shared/services/withTimeout';

import {CONN_METRIC} from '../../types/deviceConnectionMetrics.types';
import {INGRESS_AUDIT_STREAM_CAP} from '../../utils/deviceConnectionIngressAuditStream.util';

import type {RedisStream, StreamEntry} from '@platform/redis/RedisStream';

const SCHEMA = 'ingress-audit-v1';
const GROUP = 'ingress-audit-drainer';
// One multi-row INSERT per kind stays a single round trip at this size.
const BATCH = 500;

// Per-deployment keyspace on shared Redis; a stream and a list cannot share a key
export function ingressAuditStreamKey(): string {
    return `${tuning.redis.keyPrefix}:ingress-audit-stream`;
}

const KINDS = new Set(['connection', 'rejection', 'disconnect']);

// The buffer module owns the event shapes; here only the kind is checked.
interface AuditEvent {
    kind: string;
}

function parse<E extends AuditEvent>(entry: StreamEntry): E | null {
    if (entry.fields.schema !== SCHEMA || !entry.fields.event) return null;
    try {
        const event = JSON.parse(entry.fields.event) as E;
        return KINDS.has(event?.kind) ? event : null;
    } catch {
        return null;
    }
}

interface AuditBatch<E> {
    events: E[];
    sourceIds: string[];
}

/** What IngressAuditStream offers its takers. */
interface IngressAuditStreamContract
    extends Pick<
        IngressAuditStream,
        | 'resetIngressAuditStreamForTests'
        | 'appendIngressAuditEvent'
        | 'startIngressAuditDrainer'
        | 'stopIngressAuditDrainer'
    > {}

@Injectable()
export class IngressAuditStream implements IngressAuditStreamContract {
    private readonly logger = getLogger('ingress-audit-stream');

    private stream: RedisStream | undefined;

    private drainerStream: RedisStream | undefined;

    private active: StreamDrain | undefined;

    public constructor(
        private readonly streamDrainer: StreamDrainer,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    private getStream(): RedisStream {
        this.stream ??= commandStream('ingress-audit', ingressAuditStreamKey());
        return this.stream;
    }

    private getDrainerStream(): RedisStream {
        this.drainerStream ??= blockingStream(
            'ingress-audit',
            ingressAuditStreamKey()
        );
        return this.drainerStream;
    }

    resetIngressAuditStreamForTests(): void {
        this.stream = undefined;
        this.drainerStream = undefined;
    }

    // Throws when Redis fails so the caller writes PostgreSQL; late entries are idempotent
    async appendIngressAuditEvent(json: string): Promise<void> {
        const id = await withTimeout(
            () =>
                this.getStream().appendIfBelowCap(
                    {schema: SCHEMA, event: json},
                    {
                        cap: INGRESS_AUDIT_STREAM_CAP,
                        ttlMs: 0,
                        rateLabel: 'ingress_audit'
                    }
                ),
            tuning.status.redisAppendTimeoutMs,
            'ingress audit append'
        );
        if (id === null)
            throw new Error('ingress audit stream refused the row');
    }

    private makeDrainer<E extends AuditEvent>(
        persist: (events: E[]) => Promise<void>
    ): StreamDrain {
        return this.streamDrainer.createStreamDrainer<AuditBatch<E>>({
            name: 'ingress-audit-stream',
            group: GROUP,
            leaderName: GROUP,
            consumer: `i-${getInstanceId()}`,
            getStream: this.getDrainerStream.bind(this),
            coalesce: (entries) => {
                const batch: AuditBatch<E> = {events: [], sourceIds: []};
                const poisonIds: string[] = [];
                for (const entry of entries) {
                    const event = parse<E>(entry);
                    if (!event) {
                        poisonIds.push(entry.id);
                        continue;
                    }
                    batch.events.push(event);
                    batch.sourceIds.push(entry.id);
                }
                return {
                    batches: batch.events.length > 0 ? [batch] : [],
                    poisonIds
                };
            },
            sourceIdsOf: (batch) => batch.sourceIds,
            // One FIFO: a disconnect must not land before its connection row.
            orderingKeyOf: () => 'ingress-audit',
            deleteAcked: true,
            // A refused row is logged and dropped; an outage keeps the batch pending (idempotent)
            writeBatch: async (batch) => {
                const outcome = await isolatePoisonRows(batch.events, (chunk) =>
                    persist([...chunk])
                );
                for (const {row, error} of outcome.poison) {
                    this.observabilityRecorder.incrementCounter(
                        CONN_METRIC.ingressAuditPoison
                    );
                    this.logger.error(
                        'ingress-audit %s row dropped, database refuses it',
                        row.kind,
                        {err: error}
                    );
                }
                if (outcome.retry.length > 0) throw outcome.retryError;
                this.observabilityRecorder.incrementCounter(
                    CONN_METRIC.ingressAuditFlushedTotal
                );
            },
            counters: {
                poison: 'ingress_audit_stream_poison',
                poisonDropped: 'ingress_audit_stream_poison_dropped',
                drained: 'ingress_audit_stream_drained',
                drainErrors: 'ingress_audit_stream_drain_errors',
                ackErrors: 'ingress_audit_stream_ack_errors',
                reclaimed: 'ingress_audit_stream_reclaimed',
                cycleErrors: 'ingress_audit_stream_cycle_errors'
            },
            drainTuning: {
                batchSize: BATCH,
                batchWindowMs: 200,
                blockMs: 1000,
                retryMs: 1000,
                poisonDeliveries: 5
            },
            redisTuning: {
                leaderRenewMs: tuning.redis.leaderRenewMs,
                leaderLeaseMs: tuning.redis.leaderLeaseMs
            },
            logger: this.logger
        });
    }

    startIngressAuditDrainer<E extends AuditEvent>(
        persist: (events: E[]) => Promise<void>
    ): void {
        if (this.active) return;
        this.active = this.makeDrainer(persist);
        this.active.start();
    }

    async stopIngressAuditDrainer(): Promise<void> {
        await this.active?.stop();
        this.active = undefined;
    }
}
