import {tuning} from '../../config';
import RpcError from '../types/RpcError';

type FirmwareMethodKind =
    | 'update'
    | 'ota'
    | 'trvUpdate'
    | 'bluCall'
    | 'scheduleCalls';

// Lower-case names of the firmware methods.
const KIND_BY_NAME: ReadonlyMap<string, FirmwareMethodKind> = new Map([
    ['shelly.update', 'update'],
    ['blutrv.updatefirmware', 'trvUpdate'],
    ['trv.updatefirmware', 'trvUpdate'],
    ['blutrv.call', 'bluCall'],
    ['schedule.create', 'scheduleCalls'],
    ['schedule.update', 'scheduleCalls']
]);

const OTA_PREFIX = 'ota.';
const OTA_REVERT = 'ota.revert';
const CANDIDATE_PREFIXES: readonly string[] = [
    OTA_PREFIX,
    ...KIND_BY_NAME.keys()
];
const MAX_NESTED_CALLS = 4;

function isAsciiLetter(code: number): boolean {
    return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isAsciiWordChar(code: number): boolean {
    return isAsciiLetter(code) || (code >= 48 && code <= 57) || code === 95;
}

/** True for Namespace.Method shapes: dot-separated ASCII words, letter first. */
export function isPlainMethodName(method: string): boolean {
    let segmentStart = true;
    let dots = 0;
    for (let i = 0; i < method.length; i += 1) {
        const code = method.charCodeAt(i);
        if (code === 46) {
            if (segmentStart) return false;
            segmentStart = true;
            dots += 1;
        } else if (
            segmentStart ? !isAsciiLetter(code) : !isAsciiWordChar(code)
        ) {
            return false;
        } else {
            segmentStart = false;
        }
    }
    return dots > 0 && !segmentStart;
}

/** Shelly method names are plain ASCII; anything else could hide a name. */
export function assertPlainMethodName(method: string): void {
    if (isPlainMethodName(method)) return;
    throw RpcError.Domain('ValidationFailed', {
        message: 'Method name must be Namespace.Method in plain ASCII',
        details: {reason: 'invalid_method_name'}
    });
}

function startsWithIgnoreCase(
    value: string,
    from: number,
    prefix: string
): boolean {
    if (value.length - from < prefix.length) return false;
    for (let i = 0; i < prefix.length; i += 1) {
        const code = value.charCodeAt(from + i);
        const lower = code >= 65 && code <= 90 ? code + 32 : code;
        if (lower !== prefix.charCodeAt(i)) return false;
    }
    return true;
}

// Allocation-free: only a prefix hit lowercases the name.
function isCandidate(method: string): boolean {
    for (const prefix of CANDIDATE_PREFIXES) {
        if (startsWithIgnoreCase(method, 0, prefix)) return true;
    }
    return false;
}

function hasUrl(params: unknown): boolean {
    if (typeof params !== 'object' || params === null) return false;
    const url = (params as Record<string, unknown>).url;
    return url !== undefined && url !== null;
}

function deny(method: string, reason: string): never {
    throw RpcError.Domain('PermissionDenied', {
        message: 'Firmware method is not allowed on this path',
        details: {reason, method: method.slice(0, 64)}
    });
}

/** Raw-path guard (defence in depth; device scripts can still reach firmware). */
export function assertFirmwareMethodAllowed(
    method: string,
    params?: unknown,
    depth = 0
): void {
    assertPlainMethodName(method);
    if (!isCandidate(method)) return;
    const name = method.toLowerCase();
    const kind = name.startsWith(OTA_PREFIX) ? 'ota' : KIND_BY_NAME.get(name);
    if (kind === undefined) return;
    switch (kind) {
        case 'update':
            if (hasUrl(params)) deny(method, 'firmware_url_not_allowed');
            return;
        case 'ota':
            // Revert carries no image or URL.
            if (name === OTA_REVERT) return;
            if (!tuning.firmware.allowRawOta) deny(method, 'raw_ota_disabled');
            return;
        case 'trvUpdate':
            if (hasUrl(params) && !tuning.firmware.allowRawOta) {
                deny(method, 'raw_ota_disabled');
            }
            return;
        case 'bluCall': {
            const inner = (params as {method?: unknown} | null | undefined)
                ?.method;
            if (typeof inner !== 'string') return;
            if (depth >= MAX_NESTED_CALLS) deny(method, 'nested_too_deep');
            assertFirmwareMethodAllowed(
                inner,
                (params as {params?: unknown}).params,
                depth + 1
            );
            return;
        }
        case 'scheduleCalls': {
            // The device runs each stored call later, out of sight of this guard.
            const calls = (params as {calls?: unknown} | null | undefined)
                ?.calls;
            if (!Array.isArray(calls)) return;
            if (depth >= MAX_NESTED_CALLS) deny(method, 'nested_too_deep');
            for (const call of calls) {
                const inner = (call as {method?: unknown} | null)?.method;
                if (typeof inner !== 'string') continue;
                assertFirmwareMethodAllowed(
                    inner,
                    (call as {params?: unknown}).params,
                    depth + 1
                );
            }
            return;
        }
    }
}
