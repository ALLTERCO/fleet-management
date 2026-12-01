// PostgreSQL refuses NUL and lone surrogates, so they are escaped to visible `\uXXXX` text, never dropped.

// NUL, a high surrogate without a low one, a low one without a high.
const UNSAFE_ESCAPE =
    /\\u0000|\\ud[89ab][0-9a-f]{2}(?!\\ud[c-f][0-9a-f]{2})|(?<!\\ud[89ab][0-9a-f]{2})\\ud[c-f][0-9a-f]{2}/i;
const LONE_SURROGATE_SOURCE =
    '[\\ud800-\\udbff](?![\\udc00-\\udfff])|(?<![\\ud800-\\udbff])[\\udc00-\\udfff]';
const HAS_LONE_SURROGATE = new RegExp(LONE_SURROGATE_SOURCE);
const LONE_SURROGATES = new RegExp(LONE_SURROGATE_SOURCE, 'g');
const ID_SHAPE = /^[\x20-\x7e]{0,128}$/;

/** True when the JSON text may decode to a NUL or a lone surrogate. Copies nothing. */
export function jsonTextMayBeUnsafe(text: string): boolean {
    // Cheap substring scans first: most escaped text is plain Unicode like \u00e9.
    if (!text.includes('\\u')) return false;
    if (
        !text.includes('\\u0000') &&
        !text.includes('\\ud') &&
        !text.includes('\\uD')
    ) {
        return false;
    }
    return UNSAFE_ESCAPE.test(text);
}

function hex(code: number): string {
    return `\\u${code.toString(16).padStart(4, '0')}`;
}

/** Escapes NUL and lone surrogates in one string. Returns the same string when clean. */
export function escapeUnsafeText(value: string): string {
    if (!value.includes('\0') && !HAS_LONE_SURROGATE.test(value)) return value;
    return value
        .split('\0')
        .join(hex(0))
        .replace(LONE_SURROGATES, (c) => hex(c.charCodeAt(0)));
}

/** A device id: printable ASCII, at most 128 characters, no control characters. An empty id stays legal: the gate gives it a per-address fallback. */
export function isSafeDeviceId(value: unknown): value is string {
    return typeof value === 'string' && ID_SHAPE.test(value);
}

export interface EscapeResult<T> {
    value: T;
    // True when at least one string or key was escaped.
    escaped: boolean;
}

/** Deep copy-on-change escape of every string and object key in a JSON value. */
export function escapeUnsafeDeep<T>(value: T): EscapeResult<T> {
    const state = {escaped: false};
    const out = walk(value, state) as T;
    return {value: out, escaped: state.escaped};
}

function walk(value: unknown, state: {escaped: boolean}): unknown {
    if (typeof value === 'string') {
        const next = escapeUnsafeText(value);
        if (next !== value) state.escaped = true;
        return next;
    }
    if (Array.isArray(value)) {
        let copy: unknown[] | null = null;
        for (let i = 0; i < value.length; i++) {
            const next = walk(value[i], state);
            if (next !== value[i]) {
                copy ??= value.slice();
                copy[i] = next;
            }
        }
        return copy ?? value;
    }
    if (typeof value === 'object' && value !== null) {
        const record = value as Record<string, unknown>;
        const keys = Object.keys(record);
        const entries: [string, unknown][] = [];
        let changed = false;
        for (const key of keys) {
            const nextKey = escapeUnsafeText(key);
            const next = walk(record[key], state);
            if (nextKey !== key) state.escaped = true;
            if (nextKey !== key || next !== record[key]) changed = true;
            entries.push([nextKey, next]);
        }
        // fromEntries defines own properties, so a "__proto__" key stays data.
        return changed ? Object.fromEntries(entries) : value;
    }
    return value;
}

export type ParsedFrame =
    | {
          ok: true;
          value: unknown;
          sanitized: boolean;
          // The frame's own `src` held an unsafe character; an id is refused, never escaped.
          unsafeSrc: boolean;
      }
    | {ok: false};

/**
 * Parses a device JSON frame and escapes unsafe characters in its values.
 * A clean frame (the normal case) is parsed once and never copied or walked.
 */
export function parseDeviceFrame(text: string): ParsedFrame {
    let value: unknown;
    try {
        value = JSON.parse(text);
    } catch {
        return {ok: false};
    }
    if (!jsonTextMayBeUnsafe(text)) {
        return {ok: true, value, sanitized: false, unsafeSrc: false};
    }
    const src = (value as {src?: unknown} | null)?.src;
    const unsafeSrc = typeof src === 'string' && escapeUnsafeText(src) !== src;
    const result = escapeUnsafeDeep(value);
    return {
        ok: true,
        value: result.value,
        sanitized: result.escaped,
        unsafeSrc
    };
}
