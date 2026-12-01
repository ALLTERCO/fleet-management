import {isIP} from 'node:net';

import type express from 'express';

// IP hosts and localhost cannot be HSTS hosts (RFC 6797), so no header there.
function isPolicyHost(hostname: string): boolean {
    const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
    return host !== '' && host !== 'localhost' && isIP(host) === 0;
}

// Only on HTTPS (req.secure follows X-Forwarded-Proto via trust proxy). No
// subdomains, no preload. 0 sends max-age=0 so browsers drop an old policy.
export function hstsMiddleware(maxAgeSec: number): express.RequestHandler {
    const value = `max-age=${Math.max(0, Math.floor(maxAgeSec))}`;
    return (req, res, next) => {
        if (req.secure && isPolicyHost(req.hostname)) {
            res.setHeader('Strict-Transport-Security', value);
        }
        next();
    };
}
