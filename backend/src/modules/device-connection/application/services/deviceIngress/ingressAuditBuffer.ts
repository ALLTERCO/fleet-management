// Enqueue is one fast Redis push on connect instead of an inline Postgres write
import {randomUUID} from 'node:crypto';

import {Injectable} from '@nestjs/common';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {ingressAudit} from '@platform/redis/services/redisServices.service';
import {getLogger} from '@platform/shared/services/logging/logger';
import {
    escapeUnsafeDeep,
    jsonTextMayBeUnsafe
} from '@platform/shared/utils/escapeUnsafeText';

import {
    bulkInsertConnections,
    bulkInsertRejections,
    bulkMarkDisconnected
} from '../../../adapters/repositories/deviceIngress/deviceIngressRepository';
import {CONN_METRIC} from '../../types/deviceConnectionMetrics.types';
import {IngressAuditStream} from './ingressAuditStream';

import type {RecordRejectionInput} from '../../types/deviceIngress/deviceConnectionDeviceIngressRepository.types';
import type {
    IngressAuditEvent,
    IngressConnectionEvent,
    IngressDisconnectEvent,
    IngressRejectionEvent
} from '../../types/deviceIngress/deviceConnectionIngressAuditBuffer.types';

type EnqueueIngressConnectionInput = Omit<
    IngressConnectionEvent,
    'kind' | 'id' | 'createdAt'
>;

type PersistIngressAudit = (records: IngressAuditEvent[]) => Promise<void>;

// Each kind goes to its own table in one multi-row INSERT.
export async function persistIngressAudit(
    records: IngressAuditEvent[]
): Promise<void> {
    await bulkInsertConnections(
        records.filter(
            (r): r is IngressConnectionEvent => r.kind === 'connection'
        )
    );
    await bulkInsertRejections(
        records.filter(
            (r): r is IngressRejectionEvent => r.kind === 'rejection'
        )
    );
    await bulkMarkDisconnected(
        records.filter(
            (r): r is IngressDisconnectEvent => r.kind === 'disconnect'
        )
    );
}

// Stream takes new rows; list only holds old-build leftovers, remove after one release
const LIST_MAXLEN = 100_000;
const LIST_TTL_MS = 3_600_000;

// Puts a leftover list row back after its flush failed.
export async function requeueIngressAuditToList(
    event: IngressAuditEvent
): Promise<void> {
    await ingressAudit.push(JSON.stringify(event), LIST_MAXLEN, LIST_TTL_MS);
}

export async function drainIngressAudit(
    max: number,
    recorder: ObservabilityRecorder
): Promise<IngressAuditEvent[]> {
    const raw = await ingressAudit.drain(max);
    const events: IngressAuditEvent[] = [];
    for (const item of raw) {
        const parsed = parseEvent(item, recorder);
        if (parsed) events.push(parsed);
    }
    return events;
}

function parseEvent(
    raw: string,
    recorder: ObservabilityRecorder
): IngressAuditEvent | null {
    try {
        const parsed = JSON.parse(raw) as IngressAuditEvent;
        if (
            parsed?.kind === 'connection' ||
            parsed?.kind === 'rejection' ||
            parsed?.kind === 'disconnect'
        )
            return parsed;
        recorder.incrementCounter(CONN_METRIC.ingressAuditUnknownKind);
        return null;
    } catch {
        recorder.incrementCounter(CONN_METRIC.ingressAuditPoison);
        return null;
    }
}

/** What IngressAuditBuffer offers its takers. */
interface IngressAuditBufferContract
    extends Pick<
        IngressAuditBuffer,
        | 'enqueueIngressDisconnect'
        | 'enqueueIngressConnection'
        | 'enqueueIngressRejection'
        | 'enqueueIngressAudit'
    > {}

@Injectable()
export class IngressAuditBuffer implements IngressAuditBufferContract {
    private readonly logger = getLogger('ingress-audit-buffer');

    constructor(
        private readonly auditStream: IngressAuditStream,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    async enqueueIngressDisconnect(input: {
        id: string;
        organizationId: string;
        reason: string;
    }): Promise<void> {
        await this.enqueueIngressAudit({
            kind: 'disconnect',
            disconnectedAt: new Date().toISOString(),
            ...input
        });
    }

    // Mint id and timestamp before enqueue so live sessions register before the row flushes
    async enqueueIngressConnection(
        input: EnqueueIngressConnectionInput
    ): Promise<string> {
        const id = randomUUID();
        await this.enqueueIngressAudit({
            kind: 'connection',
            id,
            createdAt: new Date().toISOString(),
            ...input
        });
        return id;
    }

    async enqueueIngressRejection(input: RecordRejectionInput): Promise<void> {
        await this.enqueueIngressAudit({
            kind: 'rejection',
            id: randomUUID(),
            createdAt: new Date().toISOString(),
            ...input
        });
    }

    async enqueueIngressAudit(
        event: IngressAuditEvent,
        persist: PersistIngressAudit = persistIngressAudit
    ): Promise<void> {
        // NUL or lone surrogate would fail the bulk insert; keep the visible escaped form
        let safe = event;
        let json = JSON.stringify(event);
        if (jsonTextMayBeUnsafe(json)) {
            safe = escapeUnsafeDeep(event).value;
            json = JSON.stringify(safe);
        }
        try {
            await this.auditStream.appendIngressAuditEvent(json);
        } catch {
            // Durable history: on Redis failure keep minted id and time via the idempotent bulk writer
            this.observabilityRecorder.incrementCounter(
                CONN_METRIC.ingressAuditPostgresFallback
            );
            try {
                await persist([safe]);
            } catch (err) {
                this.observabilityRecorder.incrementCounter(
                    CONN_METRIC.ingressAuditDropped
                );
                this.logger.warn(
                    'ingress audit %s row lost: Redis and PostgreSQL refused it',
                    safe.kind,
                    {err}
                );
                throw err;
            }
        }
    }
}
