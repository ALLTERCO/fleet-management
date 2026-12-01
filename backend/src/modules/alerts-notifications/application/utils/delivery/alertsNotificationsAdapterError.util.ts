/**
 * Reads retry and HTTP hints off whatever a delivery adapter throws.
 */

interface AdapterErrorFields {
    errorMessage: string;
    httpStatus?: number | null;
    retryAfterSec?: number | null;
    providerCode?: string | null;
}

// Pull retry/HTTP hints off any shape the adapter throws so
// scheduleRetryAfter() sees Retry-After even when wrapped in an Error.
export function extractAdapterErrorFields(err: unknown): AdapterErrorFields {
    if (err && typeof err === 'object') {
        const e = err as Record<string, unknown>;
        const result: AdapterErrorFields = {
            errorMessage:
                err instanceof Error
                    ? (err.message ?? String(err))
                    : typeof e.errorMessage === 'string'
                      ? e.errorMessage
                      : String(err)
        };
        if (typeof e.httpStatus === 'number') result.httpStatus = e.httpStatus;
        if (typeof e.retryAfterSec === 'number') {
            result.retryAfterSec = e.retryAfterSec;
        }
        if (typeof e.providerCode === 'string') {
            result.providerCode = e.providerCode;
        }
        return result;
    }
    return {errorMessage: String(err)};
}
