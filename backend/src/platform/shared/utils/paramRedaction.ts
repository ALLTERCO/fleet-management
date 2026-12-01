import {redactJsonString} from './redactJsonString';
import {redactFirmwareFileUrls} from './secretFingerprint';

// Substrings that mark a key as secret-bearing, so it never reaches JSONB in
// cleartext. Specific names — not a bare 'key', which would redact pubkey etc.
const SENSITIVE_KEY_SUBSTRINGS = [
    'password',
    'passphrase',
    'secret',
    'token',
    'authorization',
    'bearer',
    'credential',
    'dkim',
    'apikey',
    'api_key',
    'privatekey',
    'private_key',
    'accesskey',
    'access_key',
    'encryptionkey',
    'encryption_key',
    'masterkey',
    'signingkey'
];

// Exact-match keys too short/ambiguous to be substrings (e.g. 'pat' is a
// substring of 'path'/'update'; 'pass' is the Wi-Fi/AP PSK and MQTT password
// relayed via SetConfig — Shelly names the field `pass`, not `password`; 'psk'
// is the pre-shared key). Exact match so 'passthrough' etc. stay untouched.
const SENSITIVE_KEY_EXACT: readonly string[] = Object.freeze([
    'pat',
    'pass',
    'psk',
    'ha1',
    'ha1_hex',
    'ha1_new_hex',
    'uploadticket',
    'upload_ticket'
]);

// SSOT predicate for "this key may carry a secret" — case-insensitive.
export function isSensitiveParamKey(key: string): boolean {
    const lower = key.toLowerCase();
    if (SENSITIVE_KEY_EXACT.includes(lower)) return true;
    return SENSITIVE_KEY_SUBSTRINGS.some((needle) => lower.includes(needle));
}

export const REDACTED_PLACEHOLDER = '[REDACTED]';

// Recursively redact values under secret-looking keys. Returns the original
// reference (allocation-free) when nothing was scrubbed; never mutates input.
// Exported as the single home for deep param redaction (audit + WS debug log).
export function scrubSensitiveValues(value: unknown, method?: string): unknown {
    if (typeof value === 'string') {
        // A firmware download URL carries its token in the path.
        return redactFirmwareFileUrls(
            redactJsonString(
                value,
                (parsed) => scrubSensitiveValues(parsed, method),
                REDACTED_PLACEHOLDER
            )
        );
    }
    if (Array.isArray(value)) {
        let changed = false;
        const out = value.map((item) => {
            const scrubbed = scrubSensitiveValues(item, method);
            if (scrubbed !== item) changed = true;
            return scrubbed;
        });
        return changed ? out : value;
    }
    if (value === null || typeof value !== 'object') return value;
    let changed = false;
    const out: Record<string, unknown> = {};
    // A header-style entry {name, value, secret: true} keeps its secret under
    // the generic key `value`.
    const flaggedSecret = (value as {secret?: unknown}).secret === true;
    const nestedMethod = (value as {method?: unknown}).method;
    const rpcMethod = privateKeyUpload(method)
        ? method
        : typeof nestedMethod === 'string'
          ? nestedMethod
          : method;
    for (const [key, child] of Object.entries(
        value as Record<string, unknown>
    )) {
        if (
            isSensitiveParamKey(key) ||
            (flaggedSecret && key === 'value') ||
            (key.toLowerCase() === 'data' && privateKeyUpload(rpcMethod))
        ) {
            out[key] = REDACTED_PLACEHOLDER;
            changed = true;
            continue;
        }
        const scrubbed = scrubSensitiveValues(child, rpcMethod);
        if (scrubbed !== child) changed = true;
        out[key] = scrubbed;
    }
    return changed ? out : value;
}

function privateKeyUpload(method?: string): boolean {
    return /^(?:shelly|security)\.put(?:tlsclient|httpserver)key(?:\s|$)/i.test(
        method ?? ''
    );
}

// Methods whose params must never be logged (auth, tokens, secrets)
const SENSITIVE_METHODS: readonly string[] = Object.freeze([
    'user.authenticate',
    'user.refresh',
    'user.rotatetoken',
    'user.authenticatealexa',
    'user.refreshalexa',
    'user.create',
    'user.changepassword',
    'user.resetpassword',
    'user.createserviceuser',
    'user.createpat',
    'user.revokepat',
    'plugin.upload',
    'pluginmgr.upload'
]);

// Alias dispatch rewrites method strings to `old (→new)`. Strip before lookup.
function canonicalMethod(method: string): string {
    const space = method.indexOf(' ');
    return (space > 0 ? method.slice(0, space) : method).toLowerCase();
}

export function redactSensitiveParams(
    method: string,
    params: unknown
): unknown {
    if (!params || typeof params !== 'object') return params;
    if (SENSITIVE_METHODS.includes(canonicalMethod(method))) return undefined;
    // One home for deep param redaction — shared with audit persistence so the
    // WS debug log and the stored row scrub the same keys (incl. nested).
    return scrubSensitiveValues(params, canonicalMethod(method));
}
