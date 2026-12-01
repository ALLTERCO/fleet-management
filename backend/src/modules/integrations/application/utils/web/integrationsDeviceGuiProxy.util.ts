import type * as http from 'node:http';
import type * as net from 'node:net';
import type {Duplex} from 'node:stream';
import type express from 'express';

const MAX_UPGRADE_HEADER_BYTES = 32 * 1024;

const HOP_BY_HOP_HEADERS: ReadonlySet<string> = new Set([
    'connection',
    'keep-alive',
    'proxy-authenticate',
    'proxy-authorization',
    'te',
    'trailer',
    'transfer-encoding',
    'upgrade'
]);

function frameHeaders(res: express.Response): void {
    res.removeHeader('X-Frame-Options');
    res.setHeader(
        'Content-Security-Policy',
        "sandbox allow-scripts allow-forms; frame-ancestors 'self'"
    );
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
}

export function requestHeaders(
    headers: http.IncomingHttpHeaders,
    deviceIp: string
): http.OutgoingHttpHeaders {
    const out: http.OutgoingHttpHeaders = {};
    for (const [key, value] of Object.entries(headers)) {
        const lower = key.toLowerCase();
        if (HOP_BY_HOP_HEADERS.has(lower)) continue;
        if (
            lower === 'host' ||
            lower === 'cookie' ||
            lower === 'authorization' ||
            lower === 'origin' ||
            lower === 'referer' ||
            lower.startsWith('x-forwarded-') ||
            lower.startsWith('x-fm-')
        ) {
            continue;
        }
        out[key] = value;
    }
    out.host = deviceIp;
    return out;
}

export function responseHeaders(
    upstream: http.IncomingMessage,
    res: express.Response,
    proxyPrefix: string
): void {
    for (const [key, value] of Object.entries(upstream.headers)) {
        if (value === undefined) continue;
        const lower = key.toLowerCase();
        if (HOP_BY_HOP_HEADERS.has(lower)) continue;
        if (lower === 'set-cookie') continue;
        if (lower === 'server-timing' || lower.startsWith('x-fm-')) continue;
        if (
            lower === 'content-security-policy' ||
            lower === 'x-frame-options' ||
            lower === 'service-worker-allowed' ||
            lower === 'clear-site-data'
        ) {
            continue;
        }
        if (lower === 'location') {
            try {
                const location = new URL(String(value), 'http://device');
                res.setHeader(
                    key,
                    `${proxyPrefix}${location.pathname.replace(/^\//, '')}${location.search}`
                );
            } catch {}
        } else {
            res.setHeader(key, value);
        }
    }
    frameHeaders(res);
}

export function rejectUpgrade(socket: Duplex, status: string): void {
    socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
    socket.destroy();
}

export function upgradeRequest(
    request: http.IncomingMessage,
    deviceIp: string
): string {
    const incoming = new URL(request.url ?? '/rpc', 'http://localhost');
    const lines = [
        `GET ${incoming.pathname}${incoming.search} HTTP/1.1`,
        `Host: ${deviceIp}`,
        `Origin: http://${deviceIp}`
    ];
    for (const [key, value] of Object.entries(request.headers)) {
        const lower = key.toLowerCase();
        if (
            lower === 'host' ||
            lower === 'cookie' ||
            lower === 'authorization' ||
            lower === 'origin' ||
            lower.startsWith('x-forwarded-') ||
            lower.startsWith('x-fm-')
        ) {
            continue;
        }
        if (Array.isArray(value)) {
            for (const item of value) lines.push(`${key}: ${item}`);
        } else if (value !== undefined) {
            lines.push(`${key}: ${value}`);
        }
    }
    return `${lines.join('\r\n')}\r\n\r\n`;
}

export function pipeUpgradeResponse(
    upstream: net.Socket,
    downstream: Duplex,
    onHandshake: (headers: string[]) => void,
    onBytes: (bytes: number) => void
): void {
    let buffered = Buffer.alloc(0);
    const onData = (chunk: Buffer) => {
        onBytes(chunk.length);
        buffered = Buffer.concat([buffered, chunk]);
        if (buffered.length > MAX_UPGRADE_HEADER_BYTES) {
            upstream.destroy(
                new Error('Device GUI upgrade headers are too large')
            );
            return;
        }
        const boundary = buffered.indexOf('\r\n\r\n');
        if (boundary < 0) return;

        const headerLines = buffered
            .subarray(0, boundary)
            .toString('latin1')
            .split('\r\n');
        onHandshake(headerLines);
        upstream.pause();
        upstream.off('data', onData);
        const rewritten: string[] = [];
        for (const line of headerLines) {
            const separator = line.indexOf(':');
            if (
                separator <= 0 ||
                line.slice(0, separator).toLowerCase() !== 'set-cookie'
            ) {
                rewritten.push(line);
            }
        }
        downstream.write(`${rewritten.join('\r\n')}\r\n\r\n`, 'latin1');
        const rest = buffered.subarray(boundary + 4);
        if (rest.length > 0) downstream.write(rest);
        upstream.on('data', (data: Buffer) => onBytes(data.length));
        upstream.pipe(downstream);
        upstream.resume();
    };
    upstream.on('data', onData);
}
