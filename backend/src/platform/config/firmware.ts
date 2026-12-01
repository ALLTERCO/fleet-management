import path from 'node:path';

import {configRc} from './index';
import {
    getConfigSync,
    saveConfig
} from './services/configComponentConfigStore.service';
import {fmPublicBaseUrl} from './services/configZitadel.service';
import {tuning} from './tuning';

// Anchored at the backend root: src/config under tsx, dist/config when built.
const BACKEND_ROOT = path.join(__dirname, '../../..');
export const firmwareLibraryPath = path.join(
    BACKEND_ROOT,
    'uploads/firmware-library'
);
export const temporaryFirmwareUploadsPath = path.join(
    BACKEND_ROOT,
    'uploads/firmware-temp'
);

function hostOf(value: string): string | null {
    try {
        return new URL(value).hostname.toLowerCase();
    } catch {
        return null;
    }
}

/** Origins FM-hosted firmware may be fetched from: base URL, WS host, operator CSV. */
export function trustedFirmwareOrigins(): {
    origins: readonly string[];
    hosts: readonly string[];
} {
    const origins: string[] = [];
    const hosts: string[] = [];
    const base = fmPublicBaseUrl();
    if (base) {
        try {
            origins.push(new URL(base).origin);
        } catch {
            // an unparsable base URL trusts nothing
        }
    }
    const wsHost = hostOf(tuning.deviceIngress.deviceWsUrl);
    if (wsHost) hosts.push(wsHost);
    for (const entry of tuning.firmware.trustedUrlOrigins) {
        const host = hostOf(entry.includes('://') ? entry : `https://${entry}`);
        if (host) hosts.push(host);
    }
    return {origins, hosts};
}

const FIRMWARE_SETTINGS_NAME = 'firmware';

/** The stored firmware settings: components/firmware.json, else the rc defaults, else `defaults`. */
export function loadFirmwareSettings<T extends object>(defaults: T): T {
    const configured = (configRc.components as Record<string, unknown>)[
        FIRMWARE_SETTINGS_NAME
    ];
    const fallback =
        typeof configured === 'object' &&
        configured !== null &&
        !Array.isArray(configured)
            ? configured
            : defaults;
    return {...getConfigSync(FIRMWARE_SETTINGS_NAME, fallback)};
}

/** Writes the firmware settings to components/firmware.json. */
export async function saveFirmwareSettings(settings: object): Promise<void> {
    await saveConfig(FIRMWARE_SETTINGS_NAME, settings);
}
