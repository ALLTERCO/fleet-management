import crypto from 'node:crypto';

export const TTL_SEC = 300;

// Domain-separation tag: distinct from other HMAC-over-JWT_SECRET tokens.
export const PURPOSE = 'mcp-write:';

export function timingSafeEqual(a: string, b: string): boolean {
    const left = Buffer.from(a);
    const right = Buffer.from(b);
    return left.length === right.length && crypto.timingSafeEqual(left, right);
}
