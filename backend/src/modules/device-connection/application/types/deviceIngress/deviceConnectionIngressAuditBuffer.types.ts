import type {
    BulkDisconnectRecord,
    RecordRejectionInput
} from './deviceConnectionDeviceIngressRepository.types';

// Deferred connect row; caller mints `id` so the live connection registers before the write
export interface IngressConnectionEvent {
    kind: 'connection';
    id: string;
    // ISO connect time stamped at enqueue so the flushed row keeps the real connect instant
    createdAt: string;
    organizationId: string;
    identityId: string | null;
    credentialId: string | null;
    reportedExternalId: string | null;
    observedTransport: string;
    result: string;
    reasonCode: string | null;
    remoteAddressHash: string | null;
    safeDetail: Record<string, unknown>;
    userAgent: string | null;
    // Failed flushes with an unclassified error; caps a row the flusher cannot place.
    attempts?: number;
}

// A rejected connect, deferred the same way as its connection row.
export interface IngressRejectionEvent extends RecordRejectionInput {
    kind: 'rejection';
    id: string;
    createdAt: string;
    attempts?: number;
}

// Socket close applied after the batch's inserts; FIFO buffer, so its row exists first
export interface IngressDisconnectEvent extends BulkDisconnectRecord {
    kind: 'disconnect';
    attempts?: number;
}

export type IngressAuditEvent =
    | IngressConnectionEvent
    | IngressRejectionEvent
    | IngressDisconnectEvent;
