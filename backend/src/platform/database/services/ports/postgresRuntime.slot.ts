// The slot behind the database runtime for plain function files that cannot take it by constructor yet; the database module fills it when Nest builds it.
import type {PostgresRuntime} from '../databasePostgresRuntime.service';

// One slot, filled as the runtime is built.
const slot: {runtime?: PostgresRuntime} = {};

export function setPostgresRuntime(runtime: PostgresRuntime | undefined): void {
    slot.runtime = runtime;
}

/** The database runtime; throws while unset (before Nest built it). */
export function readyPostgresRuntime(): PostgresRuntime {
    if (!slot.runtime) {
        throw new Error('postgres_runtime_not_ready');
    }
    return slot.runtime;
}
