import {createHash} from 'node:crypto';

// Subject params are part of the key so a grant for one relay never covers another
const SUBJECT_KEYS = [
    'shellyID',
    'externalId',
    'deviceExternalId',
    'gatewayExternalId',
    'id',
    'flowId',
    'tokenId',
    'userId',
    'organizationId'
] as const;

// Per-call fields excluded from the digest; keep tiny, each is approved once and unseen
const VOLATILE_PARAMS: Readonly<Record<string, readonly string[]>> = {
    'switch.set': ['on'],
    'light.set': ['on', 'brightness', 'transition'],
    'cover.gotoposition': ['pos'],
    'boolean.set': ['value'],
    'number.set': ['value'],
    'text.set': ['value']
};

// Sorted recursively so a re-ordered object digests the same, avoiding duplicate grants
function canonical(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === 'object') {
        const src = value as Record<string, unknown>;
        const out: Record<string, unknown> = {};
        for (const key of Object.keys(src).sort())
            out[key] = canonical(src[key]);
        return out;
    }
    return value;
}

// Readable prefix naming the subject, so a grant is legible in the trail
export function subjectOf(params: Record<string, unknown>): string {
    const parts: string[] = [];
    for (const key of SUBJECT_KEYS) {
        const value = params[key];
        if (value === undefined || value === null) continue;
        parts.push(`${key}=${String(value)}`);
    }
    return parts.join('&');
}

// Binding part: exact approved arguments; a subject id alone would be far too wide
export function paramDigest(
    method: string,
    params: Record<string, unknown>
): string {
    const volatileKeys = VOLATILE_PARAMS[method.trim().toLowerCase()] ?? [];
    const pinned: Record<string, unknown> = {};
    for (const key of Object.keys(params)) {
        if (volatileKeys.includes(key)) continue;
        pinned[key] = params[key];
    }
    return createHash('sha256')
        .update(JSON.stringify(canonical(pinned)))
        .digest('hex')
        .slice(0, 32);
}
