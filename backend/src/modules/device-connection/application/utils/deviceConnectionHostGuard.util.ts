import {DomainError} from '@platform/shared/errors/domainError';

const IPV4_RE =
    /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/;

const HOSTNAME_RE =
    /^(?=.{1,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)*[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/;

const DNS_LOOKUP_TIMEOUT_MS = 2_000;

export function rejectNotShelly(reason: string): never {
    throw new DomainError('NotAShellyDevice', {details: {reason}});
}

export function rejectHostNotAllowed(reason: string, target: string): never {
    throw new DomainError('HostNotAllowed', {details: {reason, host: target}});
}

function ipv4ToInt(ip: string): number {
    const parts = ip.split('.').map(Number);
    return (
        ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]
    );
}

function inCidrV4(ip: string, cidr: string): boolean {
    const [network, bitsStr] = cidr.split('/');
    const bits = Number(bitsStr);
    if (bits === 0) return true;
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return (ipv4ToInt(ip) & mask) === (ipv4ToInt(network) & mask);
}

const BLOCKED_V4_CIDRS = [
    '127.0.0.0/8',
    '169.254.0.0/16',
    '224.0.0.0/4',
    '240.0.0.0/4',
    '0.0.0.0/8',
    '100.64.0.0/10',
    '255.255.255.255/32'
];

const PRIVATE_V4_CIDRS = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'];

export function classifyV4(ip: string): 'blocked' | 'private' | 'public' {
    for (const cidr of BLOCKED_V4_CIDRS) {
        if (inCidrV4(ip, cidr)) return 'blocked';
    }
    for (const cidr of PRIVATE_V4_CIDRS) {
        if (inCidrV4(ip, cidr)) return 'private';
    }
    return 'public';
}

export function rejectIpv6Resolved(rawHost: string): never {
    rejectHostNotAllowed('ipv6-not-supported', rawHost);
}

export function lookupTimeout(): Promise<never> {
    return new Promise((_resolve, reject) => {
        setTimeout(
            () => reject(new Error('dns-lookup-timeout')),
            DNS_LOOKUP_TIMEOUT_MS
        ).unref();
    });
}

export function trimmedHost(raw: unknown): string {
    if (typeof raw !== 'string') rejectNotShelly('invalid-host');
    const trimmed = raw.trim();
    if (trimmed.length === 0 || trimmed.length > 253) {
        rejectNotShelly('invalid-host');
    }
    return trimmed;
}

function looksLikeIpv6Literal(host: string): boolean {
    if (host.startsWith('[') && host.endsWith(']')) return true;
    return host.includes(':');
}

export function classifyInput(host: string): 'ipv4' | 'hostname' {
    if (looksLikeIpv6Literal(host)) rejectIpv6Resolved(host);
    if (IPV4_RE.test(host)) return 'ipv4';
    if (HOSTNAME_RE.test(host)) return 'hostname';
    rejectNotShelly('invalid-host');
}
