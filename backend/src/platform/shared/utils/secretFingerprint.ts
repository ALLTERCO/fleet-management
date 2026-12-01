// Config-free so the access log and audit scrubber can use it without the config barrel.

import crypto from 'node:crypto';

const FINGERPRINT_HEX_CHARS = 8;
const FIRMWARE_FILE_PATH = '/media/firmware-file/';
const FIRMWARE_FILE_TOKEN = /(\/media\/firmware-file\/)([^/?#\s"'&]+)/g;

// First 8 hex of the SHA-256, enough for support to match a line to a token.
export function secretFingerprint(secret: string): string {
    return crypto
        .createHash('sha256')
        .update(secret)
        .digest('hex')
        .slice(0, FINGERPRINT_HEX_CHARS);
}

export function redactedSecret(secret: string): string {
    return `[redacted:${secretFingerprint(secret)}]`;
}

// Replaces the token segment of every firmware download URL inside a string.
export function redactFirmwareFileUrls(text: string): string {
    if (!text.includes(FIRMWARE_FILE_PATH)) return text;
    return text.replace(
        FIRMWARE_FILE_TOKEN,
        (_match, prefix: string, token: string) =>
            `${prefix}${redactedSecret(token)}`
    );
}

// For stored job targets: the display copy must not keep a usable download token.
export function redactFirmwareFileUrlsDeep<T>(value: T): T {
    const json = JSON.stringify(value);
    const redacted = redactFirmwareFileUrls(json);
    return redacted === json ? value : (JSON.parse(redacted) as T);
}
