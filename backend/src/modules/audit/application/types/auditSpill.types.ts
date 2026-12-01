import type {AuditLogEntry} from '../../public/types/audit.types';

// A returned promise reports whether the entry reached the overflow stream.
export type AuditSpillHook = (
    entry: AuditLogEntry
) => Promise<boolean> | undefined;
