// Redacts secrets, key material and emails from any value before it leaves
// the server to an agent or an automation.

import {isSensitiveParamKey} from './paramRedaction';
import {redactJsonString} from './redactJsonString';

const REDACTED = '[redacted]';

// Names an agent read hides beyond the shared audit predicate (isSensitiveParamKey).
const READ_SECRET_NAME =
    /(pass|api-key|private-key|ssl[-_]?ca|ha1|cookie|session|jwt|pem)/i;

// Last word names a secret (wifiPsk, kdfSalt); scalars only, so otpEnabled or a seed object stays.
const SECRET_NOUNS: readonly string[] = ['psk', 'hmac', 'otp', 'salt', 'seed'];

// `key` is mostly an identifier in Fleet (tag, component, channel): hide only key material.
const PUBLIC_KEY_QUALIFIERS: readonly string[] = ['public', 'pub'];
const KEY_MATERIAL =
    /^(?:[0-9a-fA-F]{16,}|(?=[A-Za-z0-9+/]*[+/=])[A-Za-z0-9+/]{16,}={0,2}|(?=[\w-]*[a-z])(?=[\w-]*[A-Z])(?=[\w-]*\d)[\w-]{32,})$/;

// aesKey, AES_KEY, AESKey -> ['aes', 'key'].
function nameWords(name: string): string[] {
    return name
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean);
}

function isSecretField(name: string, value: unknown): boolean {
    if (isSensitiveParamKey(name) || READ_SECRET_NAME.test(name)) return true;
    if (typeof value !== 'string' && typeof value !== 'number') return false;
    const words = nameWords(name);
    const last = words.at(-1) ?? '';
    if (SECRET_NOUNS.includes(last)) return true;
    return (
        last === 'key' &&
        !PUBLIC_KEY_QUALIFIERS.includes(words.at(-2) ?? '') &&
        typeof value === 'string' &&
        KEY_MATERIAL.test(value)
    );
}

// A URL query or fragment parameter, judged by the same name rule as a field.
const URL_PARAM = /([?&#;])([\w.[\]-]+)=([^&#\s"'<>]*)/g;

function redactUrlParams(text: string): string {
    if (!/[?&#;]/.test(text)) return text;
    return text.replace(URL_PARAM, (whole, sep, name, value) =>
        value && isSecretField(name, value)
            ? `${sep}${name}=${REDACTED}`
            : whole
    );
}

// Keeps the first character and the domain: tells people apart, does not let anyone contact them.
const EMAIL =
    /\b([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})\b/g;

function maskEmails(text: string): string {
    return text.includes('@') ? text.replace(EMAIL, '$1***@$2') : text;
}

// Value-borne secrets: shapes that are a secret no matter the field name, so a
// token returned under an innocuous key (data, note, url) is still caught. Each
// pattern is high-precision to avoid redacting benign data:
//   PEM / OpenSSH private material · JWT (three base64url segments, eyJ header)
//   provider webhook URLs that embed a token · AWS access key · Slack token ·
//   GitHub token · Stripe secret key · Google API key.
const SECRET_VALUE =
    /-----BEGIN [A-Z ]+-----|ssh-(rsa|ed25519) |\beyJ[A-Za-z0-9_-]{6,}\.eyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}|https:\/\/(hooks\.slack\.com|discord(app)?\.com\/api\/webhooks|[a-z0-9-]+\.webhook\.office\.com)\/|\bAKIA[0-9A-Z]{16}\b|\bxox[baprs]-[A-Za-z0-9-]{10,}|\bgh[posru]_[A-Za-z0-9]{20,}|\bsk_(live|test)_[A-Za-z0-9]{16,}|\bAIza[0-9A-Za-z_-]{35}\b/;

export function redactSecrets(
    value: unknown,
    exempt?: ReadonlySet<string>
): unknown {
    if (typeof value === 'string') {
        if (SECRET_VALUE.test(value)) return REDACTED;
        // Rewrite in place first, so a JSON string with one email is masked
        // rather than replaced whole by the nested pass below.
        return redactJsonString(
            maskEmails(redactUrlParams(value)),
            (parsed) => redactSecrets(parsed, exempt),
            REDACTED
        );
    }
    if (Array.isArray(value)) return value.map((v) => redactSecrets(v, exempt));
    if (value && typeof value === 'object') {
        const out: Record<string, unknown> = {};
        for (const [key, val] of Object.entries(value)) {
            // A credential the human just approved minting is shown once and
            // never again. Scrubbing it by key name would hand back a token
            // nobody can read, which is not privacy, just breakage.
            const hide = !exempt?.has(key) && isSecretField(key, val);
            out[key] = hide ? REDACTED : redactSecrets(val, exempt);
        }
        return out;
    }
    return value;
}
