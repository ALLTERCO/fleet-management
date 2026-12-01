// SSRF guard for Discovery.AdmitDevice — IPv4-only, resolves DNS in-process.

import dns from 'node:dns/promises';

import {envBool} from '@platform/config/envReader';
import {isSaasMode} from '@platform/shared/saasMode';

import {
    classifyInput,
    classifyV4,
    lookupTimeout,
    rejectHostNotAllowed,
    rejectIpv6Resolved,
    rejectNotShelly,
    trimmedHost
} from '../../utils/deviceConnectionHostGuard.util';

import type {DeviceHostTarget} from '../../types/discovery/deviceConnectionDeviceHostGuard.types';

function isPrivateRangesAllowed(): boolean {
    // Enabled for local installs, disabled in hosted mode by default.
    return envBool('FM_DISCOVERY_ALLOW_PRIVATE', !isSaasMode());
}

function enforceV4Policy(ip: string, rawHost: string): void {
    const verdict = classifyV4(ip);
    if (verdict === 'blocked') {
        rejectHostNotAllowed('reserved-range', rawHost);
    }
    // Devices are reached on the local network; a public address is never a valid device host.
    if (verdict === 'public') {
        rejectHostNotAllowed('public-range', rawHost);
    }
    if (verdict === 'private' && !isPrivateRangesAllowed()) {
        rejectHostNotAllowed('private-range', rawHost);
    }
}

async function resolveHostname(
    host: string
): Promise<{ip: string; family: 4 | 6}> {
    try {
        const lookup = await Promise.race([
            dns.lookup(host, {verbatim: true}),
            lookupTimeout()
        ]);
        return {ip: lookup.address, family: lookup.family as 4 | 6};
    } catch {
        rejectNotShelly('unresolvable');
    }
}

// Resolve here so the caller connects by the vetted IP with no second DNS lookup to race
export async function deviceHostFromInput(
    rawHost: unknown
): Promise<DeviceHostTarget> {
    const host = trimmedHost(rawHost);
    const kind = classifyInput(host);
    if (kind === 'ipv4') {
        enforceV4Policy(host, host);
        return {host, ip: host, normalized: host};
    }
    const resolved = await resolveHostname(host);
    if (resolved.family === 6) rejectIpv6Resolved(host);
    enforceV4Policy(resolved.ip, host);
    return {host, ip: resolved.ip, normalized: host.toLowerCase()};
}
