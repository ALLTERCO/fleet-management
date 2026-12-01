// Testable without a worker_thread; caps size and arity (OWASP API4:2023) against a malicious or buggy parent.

// Expected `others.length` per method; unlisted methods skip the arity check (e.g. 'load' has 0).
const EXPECTED_IPC_ARITY: Readonly<Record<string, number>> = {
    load: 0,
    unload: 0,
    on: 2,
    add_metadata: 3,
    command_called: 5,
    commander_response: 3
};

type IpcFrameValidation =
    | {ok: true; method: string; others: unknown[]}
    | {ok: false; reason: string; idForReject?: unknown};

export function validateIpcFrame(
    args: unknown,
    maxBytes: number
): IpcFrameValidation {
    if (!Array.isArray(args) || args.length === 0) {
        return {ok: false, reason: 'ipc frame must be a non-empty array'};
    }
    let serializedLen: number;
    try {
        serializedLen = JSON.stringify(args).length;
    } catch {
        return {ok: false, reason: 'ipc frame is not JSON-serializable'};
    }
    if (serializedLen > maxBytes) {
        return {ok: false, reason: 'ipc frame exceeds size cap'};
    }
    const [method, ...others] = args as [unknown, ...unknown[]];
    if (typeof method !== 'string') {
        return {ok: false, reason: 'ipc method must be a string'};
    }
    const expected = EXPECTED_IPC_ARITY[method];
    if (expected !== undefined && others.length !== expected) {
        return {
            ok: false,
            reason: `ipc method=${method} expected ${expected} args, got ${others.length}`,
            // command_called has the request id at others[0]; echo it on reject so the parent's promise rejects.
            idForReject: others[0]
        };
    }
    return {ok: true, method, others};
}
