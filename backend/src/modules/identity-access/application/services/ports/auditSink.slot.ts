// The slot behind identity-access's audit port; app wiring fills it before boot.
import type {AuditSink} from '../../../public/ports/identityAccess.auditSink.port';
import type {
    IdentityAuditEntry,
    IdentityLoginAuditInput,
    IdentityRpcAuditInput
} from '../../../public/types/identityAccess.types';

// One slot, filled by app wiring before boot.
const slot: {sink?: AuditSink} = {};

export function setAuditSink(sink: AuditSink | undefined): void {
    slot.sink = sink;
}

/** Queues one row; null while unset: no caller waits for these, so a missing write cannot fail it. */
export function log(entry: IdentityAuditEntry): Promise<number | null> {
    return slot.sink ? slot.sink.log(entry) : Promise.resolve(null);
}

/** Queues one login row; null while unset: no caller waits for these, so a missing write cannot fail it. */
export function logLogin(
    username: string,
    ipAddress?: string,
    success?: boolean,
    errorMessage?: string,
    organizationId?: string,
    actorUserId?: string
): Promise<number | null> {
    return slot.sink
        ? slot.sink.logLogin(
              username,
              ipAddress,
              success,
              errorMessage,
              organizationId,
              actorUserId
          )
        : Promise.resolve(null);
}

/** Queues one RPC row; null while unset: no caller waits for these, so a missing write cannot fail it. */
export function logRpc(input: IdentityRpcAuditInput): Promise<number | null> {
    return slot.sink ? slot.sink.logRpc(input) : Promise.resolve(null);
}

/** Queues the row of one login; null while unset: no caller waits for these, so a missing write cannot fail it. */
export function logLoginEvent(
    input: IdentityLoginAuditInput,
    params?: unknown
): Promise<number | null> {
    return slot.sink
        ? slot.sink.logLoginEvent(input, params)
        : Promise.resolve(null);
}

/** Writes the row of one login now; rejects while unset: an awaited durable write fails its caller today. */
export function logLoginEventDurable(
    input: IdentityLoginAuditInput,
    params?: unknown
): Promise<void> {
    return slot.sink
        ? slot.sink.logLoginEventDurable(input, params)
        : Promise.reject(new Error('audit_sink_unset'));
}
