// identity-access's audit port: the rows it writes. App wiring fills it
// before boot; identity-access never imports audit itself.
import type {
    IdentityAuditEntry,
    IdentityLoginAuditInput,
    IdentityRpcAuditInput
} from '../types/identityAccess.types';

/** What identity-access asks the audit log. The app fills it at start. */
export abstract class AuditSink {
    /** Queues one row; nobody waits for it. */
    public abstract log(entry: IdentityAuditEntry): Promise<number | null>;
    /** Queues one login row. */
    public abstract logLogin(
        username: string,
        ipAddress?: string,
        success?: boolean,
        errorMessage?: string,
        organizationId?: string,
        actorUserId?: string
    ): Promise<number | null>;
    /** Queues one RPC row. */
    public abstract logRpc(
        input: IdentityRpcAuditInput
    ): Promise<number | null>;
    /** Queues the row of one login, with optional params. */
    public abstract logLoginEvent(
        input: IdentityLoginAuditInput,
        params?: unknown
    ): Promise<number | null>;
    /** Writes the row of one login now; rejects when the write fails. */
    public abstract logLoginEventDurable(
        input: IdentityLoginAuditInput,
        params?: unknown
    ): Promise<void>;
}
