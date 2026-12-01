import {McpError} from '../types/aiAssistantMcp.error';

// Stops waiting once the client cancels; the work sees the same signal.
export function untilCancelled<T>(
    signal: AbortSignal | undefined,
    work: Promise<T>
): Promise<T> {
    if (!signal) return work;
    return new Promise<T>((resolve, reject) => {
        const onAbort = () =>
            reject(
                new McpError(
                    'cancelled',
                    `Cancelled by the client: ${String(signal.reason)}`,
                    {retryable: false}
                )
            );
        signal.addEventListener('abort', onAbort, {once: true});
        if (signal.aborted) onAbort();
        work.then(resolve, reject).finally(() =>
            signal.removeEventListener('abort', onAbort)
        );
    });
}

export function isCancellation(error: unknown): boolean {
    return error instanceof McpError && error.reason === 'cancelled';
}

export function streamUnavailable(message: string): McpError {
    return new McpError('operation_unavailable', message, {retryable: true});
}
