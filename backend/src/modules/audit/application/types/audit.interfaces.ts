// Abstract classes, as in firmware, so a contract can also be an injection token.

import type {
    AuthzAuditEntry,
    AuthzAuditListParams
} from '@contracts/authz_audit';
import type {RedisStream} from '@platform/redis/RedisStream';
import type {Caller} from '@platform/rpc/Caller';
import type {ActionActor} from '@platform/rpc/types/actionActor';
import type {
    AuditEventType,
    AuditLogEntry
} from '../../public/types/audit.types';

// A connected device as the audit rows need it. The device registry connects
// the lookup, so this sink never imports the registry that writes audit rows.
export type AuditDeviceLookup = (
    shellyId: string
) => {id: number; status?: unknown} | undefined;

/** The in-memory audit queue and its flush timer. */
export abstract class AuditLogQueue {
    public abstract setSpillHook(
        hook:
            | ((entry: AuditLogEntry) => Promise<boolean> | undefined)
            | undefined
    ): void;

    public abstract startFlushTimer(): void;

    public abstract stopFlushTimer(): void;

    public abstract isFlushTimerRunning(): boolean;

    public abstract log(entry: AuditLogEntry): Promise<number | null>;

    public abstract flush(): Promise<void>;

    public abstract queueLength(): number;

    public abstract connectDeviceLookup(
        lookup: AuditDeviceLookup | undefined
    ): void;

    public abstract findDevice(shellyId: string): ReturnType<AuditDeviceLookup>;

    public abstract withDeviceRefs(entry: AuditLogEntry): AuditLogEntry;
}

/** The Redis stream that holds audit entries the queue could not keep. */
export abstract class AuditOverflowStore {
    /** Resolves true once the entry is in the stream; never rejects. */
    public abstract spillAuditEntry(entry: AuditLogEntry): Promise<boolean>;

    public abstract awaitInflightSpills(): Promise<void>;

    public abstract getOverflowStream(): RedisStream;

    public abstract drainStream(): RedisStream;

    public abstract resetSaturationStateForTests(): void;

    public abstract resetForTests(): void;
}

/** The leader-elected worker that drains the overflow stream into Postgres. */
export abstract class AuditOverflowDrain {
    public abstract start(): void;

    public abstract stop(): Promise<void>;

    public abstract isRunning(): boolean;
}

/** The interval sweep of expired audit CSV exports. */
export abstract class AuditExportSweep {
    public abstract start(): void;

    public abstract stop(): void;

    public abstract isRunning(): boolean;
}

/** The leader-gated audit retention sweep on an interval. */
export abstract class AuditRetentionSweep {
    public abstract start(): void;

    public abstract stop(): void;

    public abstract isRunning(): boolean;

    public abstract sweepOnce(): Promise<void>;
}

/** One audit.Export call, as the controller checked it, for the file writer. */
export interface AuditCsvExportInput {
    timestamp: number;
    tenantSegment: string;
    ownerId: string;
    /** Read once the file is open, so an unscoped caller still fails there. */
    organizationScope: () => string | null;
    from: Date;
    to: Date;
    eventTypes?: AuditEventType[];
}

/** Writes one audit CSV export and binds it to its owner. */
export abstract class AuditCsvExports {
    public abstract write(
        input: AuditCsvExportInput
    ): Promise<{filename: string; rows: number}>;
}

/** Reads organization.authz_audit for authz_audit.List. */
export abstract class AuthzAuditReads {
    public abstract page(
        organizationId: string,
        params: AuthzAuditListParams,
        limit: number,
        offset: number
    ): Promise<{rows: AuthzAuditEntry[]; total: number}>;
}

/** What the audit facade takes for saved-action provenance. */
export interface ActionProvenanceContract {
    actionActor(sender: Caller): ActionActor;
    isActionRegistry(registry: string): boolean;
    auditActionWrite(
        sender: Caller,
        write: {
            registry: string;
            key: string;
            operation: 'create' | 'update' | 'delete';
            actionId?: string | number;
            name?: string;
        }
    ): void;
    noteActionRun(
        sender: Caller,
        callParams: unknown,
        actionId: string | undefined
    ): Promise<void>;
}
