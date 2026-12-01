/**
 * Read a message from an unknown caught value: a string, an Error, a
 * `{message}` object, or a relay envelope `{error:{message}}`. undefined
 * when there is no real message so callers pick their own fallback.
 */
export function errorMessageOf(cause: unknown): string | undefined {
    if (cause === undefined || cause === null) return undefined;
    if (typeof cause === 'string') return cause;
    if (cause instanceof Error) return cause.message;
    if (typeof cause === 'object') {
        const o = cause as {
            message?: unknown;
            error?: {message?: unknown};
        };
        if (typeof o.message === 'string') return o.message;
        if (o.message != null) return String(o.message);
        if (typeof o.error?.message === 'string') return o.error.message;
    }
    return String(cause);
}

/** JSON-RPC code from `{code}` or a relay envelope `{error:{code}}`. */
export function errorCodeOf(cause: unknown): number | undefined {
    if (cause && typeof cause === 'object') {
        const o = cause as {code?: unknown; error?: {code?: unknown}};
        if (typeof o.code === 'number') return o.code;
        if (typeof o.error?.code === 'number') return o.error.code;
    }
    return undefined;
}

/** Readable text for a stored or shown failure; never "[object Object]". */
export function errorTextOf(cause: unknown): string {
    if (cause instanceof Error) return cause.message || cause.name;
    if (cause && typeof cause === 'object') {
        const o = cause as {message?: unknown; error?: unknown};
        if (typeof o.message === 'string' && o.message) return o.message;
        if (o.message && typeof o.message === 'object') {
            return errorTextOf(o.message);
        }
        if (typeof o.error === 'string' && o.error) return o.error;
        if (o.error && typeof o.error === 'object') return errorTextOf(o.error);
        try {
            return JSON.stringify(cause);
        } catch {
            return 'unknown error';
        }
    }
    return cause == null || cause === '' ? 'unknown error' : String(cause);
}
