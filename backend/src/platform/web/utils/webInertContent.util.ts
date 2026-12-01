import type express from 'express';

const ACTIVE_CONTENT_TYPES = new Set([
    'image/svg+xml',
    'text/html',
    'application/xhtml+xml',
    'text/xml',
    'application/xml',
    'text/javascript',
    'application/javascript'
]);

// True for a type a browser can run as script when opened as a page.
export function isActiveContentType(contentType: string | undefined): boolean {
    const bare = (contentType ?? '').split(';')[0]!.trim().toLowerCase();
    return ACTIVE_CONTENT_TYPES.has(bare);
}

// Content someone else authored renders but never acts as Fleet.
export function applyInertContentHeaders(
    res: Pick<express.Response, 'setHeader'>,
    options: {frameAncestors: "'self'" | "'none'"}
): void {
    res.setHeader(
        'Content-Security-Policy',
        `sandbox; default-src 'none'; frame-ancestors ${options.frameAncestors}`
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
}
