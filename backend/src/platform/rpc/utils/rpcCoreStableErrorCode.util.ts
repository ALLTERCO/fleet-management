import RpcError from '../types/RpcError';

// Driver and system codes are short upper-case tokens (23505, ECONNREFUSED).
const SAFE_CODE = /^[A-Z0-9_]{1,40}$/;

/** A numeric RPC code, else a driver or system code; never the error's text. */
export function stableErrorCode(err: unknown): string {
    const rpc = RpcError.codeOf(err);
    if (rpc !== undefined) return String(rpc);
    const code =
        err !== null && typeof err === 'object'
            ? (err as {code?: unknown}).code
            : undefined;
    return typeof code === 'string' && SAFE_CODE.test(code) ? code : 'none';
}
