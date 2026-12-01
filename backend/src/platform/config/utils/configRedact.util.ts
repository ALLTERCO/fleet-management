// Leaf module: kept import-light so tests skip the config barrel.

import {
    ESCAPE_MAX,
    keyIsQuoted,
    nameBefore,
    valueStart
} from './configRedactScan.util';

// The one list of secret words. Object keys read it as substrings; log text
// reads it as name endings (see isSecretName), which keeps keyId and cacheKey readable.
const SECRET_WORDS: readonly string[] = [
    'secret',
    'password',
    'passwd',
    'passphrase',
    'token',
    'credential',
    'masterkey',
    'dkim',
    'bearer',
    'authorization'
];

// Boot-config logging is deliberately more aggressive than param redaction:
// a bare 'key' is fine here (no user data to false-positive on).
const REDACT_PATTERNS = new RegExp([...SECRET_WORDS, 'key'].join('|'), 'i');

// Whole names that are secrets but too short to match as a substring.
const SHORT_SECRET_NAMES = /^(pass|pwd)$/i;

function isSecretObjectKey(key: string): boolean {
    return REDACT_PATTERNS.test(key) || SHORT_SECRET_NAMES.test(key);
}

// Value-based, so a URL under any key name (url, dsn, endpoint) is covered.
// With a colon the user stays and the password goes; without one the whole
// userinfo may be a token, so it goes.
// The lookbehind makes the scan start at a scheme start only, so a long run of
// letters is read once, not once per position.
const URL_USERINFO = /(?<![a-z0-9+.-])([a-z][a-z0-9+.-]*:\/\/)([^/?#\s@]*)@/gi;

export function stripUrlUserinfo(value: string): string {
    if (!value.includes('://')) return value;
    return value.replace(URL_USERINFO, (_m, scheme: string, info: string) => {
        const colon = info.indexOf(':');
        return colon < 0
            ? `${scheme}[REDACTED]@`
            : `${scheme}${info.slice(0, colon)}:[REDACTED]@`;
    });
}

export function redactSecretsForLog(obj: unknown): unknown {
    return JSON.parse(
        JSON.stringify(obj, (k, v) =>
            typeof v !== 'string'
                ? v
                : isSecretObjectKey(k)
                  ? '[REDACTED]'
                  : stripUrlUserinfo(v)
        )
    );
}

// ---- Secrets written inside plain message text ----------------------------
//
// Every pattern has bounded repeats and no nested quantifier, and a literal
// guard (the keyword prefilter gitleaks and trufflehog use) so a line without
// the literal never runs the regex. The caller bounds the input length.

export const REDACTED = '[REDACTED]';

// A name ends in one of these words, anywhere inside it (csrftoken).
const DISTINCT_NAME_ENDINGS: readonly string[] = [
    ...SECRET_WORDS.filter((w) => w !== 'bearer' && w !== 'dkim'),
    'credentials',
    'apikey',
    'privatekey',
    'secretkey',
    'accesskey',
    'signingkey',
    'encryptionkey',
    'sshkey',
    'authkey'
];

// A short word counts only as a whole name part: pass in db_pass, not bypass.
const PART_NAME_ENDINGS: readonly string[] = [
    'pass',
    'pwd',
    'sig',
    'signature',
    'cookie',
    'dkim'
];

// Name parts: split on _ . - and on a lower-to-upper step (accessToken).
const NAME_PART_SPLIT = /[_.-]+|(?<=[a-z0-9])(?=[A-Z])/;

// Names repeat on every line (org, shellyID); the answer for a name never changes.
const NAME_ANSWERS = new Map<string, boolean>();
const NAME_ANSWERS_MAX = 2048;

export function isSecretName(name: string): boolean {
    const cached = NAME_ANSWERS.get(name);
    if (cached !== undefined) return cached;
    const answer = computeIsSecretName(name);
    if (NAME_ANSWERS.size >= NAME_ANSWERS_MAX) NAME_ANSWERS.clear();
    NAME_ANSWERS.set(name, answer);
    return answer;
}

function computeIsSecretName(name: string): boolean {
    const joined = name.replace(/[_.-]+/g, '').toLowerCase();
    if (DISTINCT_NAME_ENDINGS.some((w) => joined.endsWith(w))) return true;
    const last = name.split(NAME_PART_SPLIT).pop()?.toLowerCase() ?? '';
    return PART_NAME_ENDINGS.includes(last);
}

// Values are read at one position (sticky), with bounded repeats only. The cap
// is the longest text the caller passes, so a long token is masked whole.
const VALUE_MAX = 4608;
const NOT_MASKED = '(?!\\[REDACTED\\])';
// A quoted value, plain or escaped inside a JSON string (\\"..\\").
const QUOTED =
    `\\\\{1,${ESCAPE_MAX}}["'](?:(?!\\\\{1,${ESCAPE_MAX}}["'])[^\\n]){0,${VALUE_MAX}}\\\\{1,${ESCAPE_MAX}}["']` +
    `|"(?:[^"\\\\\\n]|\\\\.){0,${VALUE_MAX}}"` +
    `|'(?:[^'\\\\\\n]|\\\\.){0,${VALUE_MAX}}'`;
const SCHEME = '(?:(?:Bearer|Basic|Digest|Token)[ \\t]+)?';

// text: name=value. The value runs to the next space, so a delimiter inside a
// secret (a,b a;b a)b a&b) does not leave its tail readable.
const TEXT_VALUE = new RegExp(
    `${NOT_MASKED}${SCHEME}(?:${QUOTED}|["']?[^\\s]{1,${VALUE_MAX}})`,
    'y'
);
// JSON key: an unquoted value is a literal, so it ends at a JSON delimiter.
const JSON_VALUE = new RegExp(
    `${NOT_MASKED}${SCHEME}(?:${QUOTED}|["']?[^\\s,}\\]"']{1,${VALUE_MAX}})`,
    'y'
);
// Header names whose value is the whole rest of the line: a second cookie, or
// the parameters of a Digest header, are part of the secret.
const HEADER_VALUE = new RegExp(
    `${NOT_MASKED}(?:${QUOTED}|[^\\n]{1,${VALUE_MAX}})`,
    'y'
);
const HEADER_NAMES: ReadonlySet<string> = new Set([
    'cookie',
    'setcookie',
    'authorization',
    'proxyauthorization'
]);

function valuePattern(name: string, jsonKey: boolean): RegExp {
    const joined = name.replace(/[_.-]+/g, '').toLowerCase();
    if (HEADER_NAMES.has(joined)) return HEADER_VALUE;
    return jsonKey ? JSON_VALUE : TEXT_VALUE;
}

// The quote that opened a masked value, and the one that closed it.
const OPENING_QUOTE = /^\\{0,3}["']/;

function maskValue(value: string): string {
    const open = OPENING_QUOTE.exec(value)?.[0] ?? '';
    const close =
        open !== '' && value.length >= open.length * 2 && value.endsWith(open)
            ? open
            : '';
    return `${open}${REDACTED}${close}`;
}

function maskNamedValues(text: string): string {
    let out = '';
    let copied = 0;
    // Each separator kind keeps its own next position, so a text that has only
    // one kind is searched for the other once, not once per separator.
    let equals = text.indexOf('=');
    let colon = text.indexOf(':');
    while (equals !== -1 || colon !== -1) {
        const useEquals = colon === -1 || (equals !== -1 && equals < colon);
        const at = useEquals ? equals : colon;
        if (useEquals) equals = text.indexOf('=', at + 1);
        else colon = text.indexOf(':', at + 1);
        if (at < copied) continue;
        const name = nameBefore(text, at);
        if (name === '' || !isSecretName(name)) continue;
        const from = valueStart(text, at);
        const pattern = valuePattern(name, keyIsQuoted(text, at));
        pattern.lastIndex = from;
        const value = pattern.exec(text);
        if (value === null) continue;
        out += `${text.slice(copied, from)}${maskValue(value[0])}`;
        copied = from + value[0].length;
    }
    return copied === 0 ? text : out + text.slice(copied);
}

// Known token shapes. The guard is a literal the shape always contains.
const TOKEN_SHAPES: ReadonlyArray<readonly [string, RegExp]> = [
    ['eyJ', /\beyJ[\w-]{8,}(?:\.[\w-]+){0,2}/g],
    [
        '-----BEGIN',
        /-----BEGIN [A-Z ]{0,30}PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]{0,30}PRIVATE KEY-----|$)/g
    ],
    ['AKIA', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
    ['gh', /\bgh[pousr]_[A-Za-z0-9]{30,}/g],
    ['github_pat_', /\bgithub_pat_[A-Za-z0-9_]{30,}/g],
    ['glpat-', /\bglpat-[\w-]{16,}/g],
    ['xox', /\bxox[abprs]-[\w-]{10,}/g],
    ['hooks.slack.com', /hooks\.slack\.com\/services\/[A-Za-z0-9/]{20,}/g],
    [
        '/api/webhooks/',
        /discord(?:app)?\.com\/api\/webhooks\/\d{6,}\/[\w-]{20,}/g
    ],
    ['_live_', /\b[sr]k_live_[A-Za-z0-9]{16,}/g],
    ['_test_', /\b[sr]k_test_[A-Za-z0-9]{16,}/g],
    ['sk-', /\bsk-[A-Za-z0-9_-]{20,}/g],
    ['AIza', /\bAIza[\w-]{35}\b/g],
    [':AA', /\b\d{8,10}:AA[\w-]{33}\b/g]
];

// Bearer and Basic credentials that stand alone, outside a named value.
const SCHEME_CREDENTIAL =
    /\b(Bearer|Basic)[ \t]+(?!\[REDACTED\])[A-Za-z0-9._~+/=-]{8,}/g;

/** Masks secrets written inside plain text. The text must already be bounded. */
export function redactSecretsInText(text: string): string {
    let out = maskNamedValues(text);
    if (out.includes('Bearer') || out.includes('Basic')) {
        out = out.replace(SCHEME_CREDENTIAL, `$1 ${REDACTED}`);
    }
    for (const [guard, shape] of TOKEN_SHAPES) {
        if (out.includes(guard)) out = out.replace(shape, REDACTED);
    }
    return stripUrlUserinfo(out);
}
