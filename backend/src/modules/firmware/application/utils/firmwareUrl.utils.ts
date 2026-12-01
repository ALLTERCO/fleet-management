import {DomainError} from '@platform/shared/errors/domainError';

import type {
    FirmwareUrlClass,
    TrustedFirmwareOrigins
} from '../types/firmware.types';

const FM_FIRMWARE_FILE_PATH_PREFIX = '/media/firmware-file/';

/** Token from an FM firmware-file URL, or null when the URL is external. */
export function firmwareFileTokenFromUrl(url: URL): string | null {
    if (!url.pathname.startsWith(FM_FIRMWARE_FILE_PATH_PREFIX)) return null;
    const token = url.pathname.slice(FM_FIRMWARE_FILE_PATH_PREFIX.length);
    return token.length > 0 && !token.includes('/') ? token : null;
}

/** Parse a firmware URL; only an invalid string is rejected (the device fetches). */
export function parseFirmwareUrl(rawUrl: string): URL {
    try {
        return new URL(rawUrl);
    } catch {
        throw DomainError.invalidParams('Firmware URL is not a valid URL');
    }
}

/** Library URLs are rebuilt on a trusted origin; the caller's origin is never trusted. */
export function classifyFirmwareUrl(
    url: URL,
    trusted: TrustedFirmwareOrigins
): FirmwareUrlClass {
    const token = firmwareFileTokenFromUrl(url);
    if (token === null) return {kind: 'external'};
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new DomainError('ValidationFailed', {
            message: 'Firmware library URL must be http or https',
            details: {reason: 'firmware_url_scheme_not_allowed'}
        });
    }
    const unconfigured =
        trusted.origins.length === 0 && trusted.hosts.length === 0;
    let origin = url.origin;
    if (!unconfigured) {
        const callerTrusted =
            url.username === '' &&
            url.password === '' &&
            (trusted.origins.includes(url.origin) ||
                trusted.hosts.includes(url.hostname.toLowerCase()));
        if (!callerTrusted) {
            if (trusted.origins.length === 0) {
                throw new DomainError('ValidationFailed', {
                    message: 'Firmware library URL host is not trusted',
                    details: {reason: 'firmware_url_host_not_trusted'}
                });
            }
            origin = trusted.origins[0];
        }
    }
    return {
        kind: 'library',
        token,
        dispatchUrl: `${origin}${FM_FIRMWARE_FILE_PATH_PREFIX}${token}`,
        unconfigured
    };
}
