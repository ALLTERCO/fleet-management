// One database call carries many rows, so a single row the database refuses
// fails them all. Splitting the run in halves finds the offender and lets every
// other row commit; a row that still fails alone is poison and is reported.
import {isPermanentDataError} from './postgresErrorClass';

export interface IsolateResult<T> {
    poison: {row: T; error: unknown}[];
    // Rows not written because of a transient error or the attempt budget.
    retry: T[];
    // The first error that was not about a row; tells an outage from a bug.
    retryError?: unknown;
    written: number;
}

export interface IsolateOptions {
    // Upper bound on write calls, so a fully poisoned batch cannot run unbounded.
    maxAttempts?: number;
}

export async function isolatePoisonRows<T>(
    rows: readonly T[],
    write: (chunk: readonly T[]) => Promise<void>,
    options: IsolateOptions = {}
): Promise<IsolateResult<T>> {
    const result: IsolateResult<T> = {poison: [], retry: [], written: 0};
    let attempts = 0;
    let transientSeen = false;
    const maxAttempts = options.maxAttempts ?? Math.max(8, rows.length * 4);

    async function run(chunk: readonly T[]): Promise<void> {
        if (chunk.length === 0) return;
        // Once the database fails for a reason that is not the row, stop trying.
        if (transientSeen || attempts >= maxAttempts) {
            result.retry.push(...chunk);
            return;
        }
        attempts++;
        try {
            await write(chunk);
            result.written += chunk.length;
            return;
        } catch (error) {
            if (!isPermanentDataError(error)) {
                transientSeen = true;
                result.retryError ??= error;
                result.retry.push(...chunk);
                return;
            }
            if (chunk.length === 1) {
                result.poison.push({row: chunk[0], error});
                return;
            }
            const mid = Math.floor(chunk.length / 2);
            await run(chunk.slice(0, mid));
            await run(chunk.slice(mid));
        }
    }

    await run(rows);
    return result;
}
