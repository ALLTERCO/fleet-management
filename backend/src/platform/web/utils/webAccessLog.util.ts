import {parse} from 'node:url';

import {isSensitiveParamKey} from '../../shared/utils/paramRedaction';
import {redactedSecret} from '../../shared/utils/secretFingerprint';

export type AccessLogLevel = 'info' | 'warn' | 'error';

export const HTTP_ACCESS_LOG_STATUS_RULES = [
    {from: 400, to: 499, level: 'warn'},
    {from: 500, to: 599, level: 'error'}
];

export function accessLogLevelForStatus(statusCode: number): AccessLogLevel {
    if (statusCode >= 500) return 'error';
    if (statusCode >= 300) return 'warn';
    return 'info';
}

// A webhook may carry its secret as ?token=, so its query never reaches a log.
function withoutHookQuery(url: string): string {
    return /^\/automation-hooks(?:\/|[?#]|$)/i.test(url)
        ? url.split('?')[0]!
        : url;
}

// Path rules: the secret is one path segment. Firmware tokens keep a short
// fingerprint so support can match a log line to a token.
const PATH_RULES: ReadonlyArray<{
    pattern: RegExp;
    replace: (match: string, prefix: string, secret: string) => string;
}> = [
    {
        pattern: /^(\/api\/tariff\/live\/)([^/?#]+)(?=$|[/?#])/i,
        replace: (_match, prefix) => `${prefix}[redacted]`
    },
    {
        pattern: /^(\/media\/firmware-file\/)([^/?#]+)(?=$|[/?#])/i,
        replace: (_match, prefix, secret) =>
            `${prefix}${redactedSecret(secret)}`
    }
];

function decodedKey(raw: string): string {
    try {
        return decodeURIComponent(raw);
    } catch {
        return raw;
    }
}

// Secret-looking query values (assetToken, token, ...) are replaced.
function redactQuery(url: string): string {
    const queryStart = url.indexOf('?');
    if (queryStart === -1) return url;
    const hashStart = url.indexOf('#', queryStart);
    const queryEnd = hashStart === -1 ? url.length : hashStart;
    const query = url
        .slice(queryStart + 1, queryEnd)
        .split('&')
        .map((pair) => {
            const eq = pair.indexOf('=');
            if (eq === -1) return pair;
            if (!isSensitiveParamKey(decodedKey(pair.slice(0, eq)))) {
                return pair;
            }
            return `${pair.slice(0, eq + 1)}${redactedSecret(pair.slice(eq + 1))}`;
        })
        .join('&');
    return `${url.slice(0, queryStart + 1)}${query}${url.slice(queryEnd)}`;
}

export function sanitizeAccessLogUrl(url: string): string {
    let target = url;
    if (!url.startsWith('/')) {
        try {
            // Match Express's parser without normalizing route dot segments.
            target = parse(url).path ?? '/';
        } catch {
            return '[invalid-url]';
        }
    }
    let out = withoutHookQuery(target);
    for (const rule of PATH_RULES) {
        out = out.replace(rule.pattern, rule.replace);
    }
    return redactQuery(out);
}

export function accessLogOptions() {
    return {
        level: 'auto',
        format: (req: any, res: any) => {
            const status = res.__statusCode || res.statusCode;
            const url = sanitizeAccessLogUrl(req.originalUrl || req.url || '');
            return `${status} ${req.method} ${url}`;
        },
        nolog: ['/health', '/metrics'],
        statusRules: HTTP_ACCESS_LOG_STATUS_RULES
    };
}
