import {randomBytes} from 'node:crypto';

import {isPrivateDeviceIp} from '@platform/web/utils/webIpValidation.util';

import type {
    DeviceGuiCookie,
    DeviceGuiIdentity
} from '../types/integrationsDeviceGuiSession.types';

export const DEVICE_GUI_COOKIE = 'fm_device_gui_session';

export function sessionTargetsIdentity(
    session: {externalId: string; targetIp: string},
    identity: DeviceGuiIdentity
): boolean {
    return (
        identity.externalId === session.externalId &&
        identity.ips.includes(session.targetIp)
    );
}

export function encodeDeviceGuiCookie(value: DeviceGuiCookie): string {
    return `${value.slotId}.${value.sessionId}.${value.secret}`;
}

export function parseDeviceGuiCookie(value: string): DeviceGuiCookie | null {
    const [slotId, sessionId, secret, extra] = value.split('.');
    if (extra !== undefined) return null;
    if (!slotId || !/^[a-f0-9]{24}$/.test(slotId)) return null;
    if (!sessionId || !/^[a-f0-9]{24}$/.test(sessionId)) return null;
    if (!secret || !/^[A-Za-z0-9_-]{43}$/.test(secret)) return null;
    return {slotId, sessionId, secret};
}

export function deviceGuiCookieValue(
    header: string | undefined
): string | undefined {
    for (const pair of header?.split(';') ?? []) {
        const separator = pair.indexOf('=');
        if (
            separator <= 0 ||
            pair.slice(0, separator).trim() !== DEVICE_GUI_COOKIE
        ) {
            continue;
        }
        try {
            return decodeURIComponent(pair.slice(separator + 1).trim());
        } catch {
            return undefined;
        }
    }
    return undefined;
}

export function record(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
}

export function lanIpsFromJdoc(jdoc: unknown): string[] {
    const status = record(record(jdoc).status);
    const candidates = [record(status.eth).ip, record(status.wifi).sta_ip];
    return candidates.filter(
        (ip, index): ip is string =>
            typeof ip === 'string' &&
            isPrivateDeviceIp(ip) &&
            candidates.indexOf(ip) === index
    );
}

export function createDeviceGuiSessionId(): string {
    return randomBytes(12).toString('hex');
}
