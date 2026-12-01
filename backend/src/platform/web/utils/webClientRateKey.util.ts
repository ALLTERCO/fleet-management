import type {Request} from 'express';

// Inlined, not imported from ../user, to keep this module's lazy-tuning contract.
const UNAUTHORIZED_USERNAME = '<UNAUTHORIZED>';

// req.ip honors `trust proxy`, so a forged X-Forwarded-For can't spoof it.
export function clientIp(req: Request): string | undefined {
    return req.ip || req.socket?.remoteAddress || undefined;
}

export function clientKey(req: Request): string {
    const username = (req as any).user?.username;
    if (
        typeof username === 'string' &&
        username &&
        username !== UNAUTHORIZED_USERNAME
    ) {
        return `u:${username}`;
    }
    return `ip:${clientIp(req) ?? '<anon>'}`;
}
