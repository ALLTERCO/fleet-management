export const SESSION_IN_USE = 'session_in_use';

// A WebSocket close reason may hold at most 123 bytes; cut on a character edge.
const MAX_CLOSE_REASON_BYTES = 123;

export function fitCloseReason(reason: string): string {
    let out = '';
    let bytes = 0;
    for (const char of reason) {
        const size = Buffer.byteLength(char);
        if (bytes + size > MAX_CLOSE_REASON_BYTES) break;
        out += char;
        bytes += size;
    }
    return out;
}
