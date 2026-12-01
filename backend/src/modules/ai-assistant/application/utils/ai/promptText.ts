// Outside text in an approval prompt shown as the machine sees it: quoted, one line, escaped

// Control and format chars (zero-width, bidi, tag) except the three layout whitespace controls
export const HIDDEN_CHARACTERS = /(?![\t\n\r])[\p{Cc}\p{Cf}]/u;

const ANY_HIDDEN = /[\p{Cc}\p{Cf}]/gu;
const DEFAULT_MAX_POINTS = 80;
const BARE_IDENTIFIER = /^[\w.:@/-]{1,64}$/u;

/** Shows each hidden character as \u{hex}, leaving the rest as it is. */
export function showHiddenCharacters(text: string): string {
    return text.replace(
        ANY_HIDDEN,
        (char) => `\\u{${(char.codePointAt(0) ?? 0).toString(16)}}`
    );
}

/** Code points in a string, counted without copying it. */
export function codePointCount(text: string): number {
    let count = text.length;
    for (let i = 0; i < text.length - 1; i++) {
        const unit = text.charCodeAt(i);
        if (
            unit >= 0xd800 &&
            unit <= 0xdbff &&
            (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00
        ) {
            count--;
            i++;
        }
    }
    return count;
}

/** Lines as split("\n") counts them (none for an empty text), without copying. */
export function lineCount(text: string): number {
    if (text === '') return 0;
    let lines = 1;
    for (
        let at = text.indexOf('\n');
        at >= 0;
        at = text.indexOf('\n', at + 1)
    ) {
        lines++;
    }
    return lines;
}

/** Quoted one-line literal, so a newline cannot fake a prompt line: NFC, escapes, capped length */
export function quoteForPrompt(
    value: unknown,
    maxPoints = DEFAULT_MAX_POINTS
): string {
    return quoteAndMeasure(value, maxPoints).quoted;
}

/** quoteForPrompt, and whether the value was cut. */
export function quoteAndMeasure(
    value: unknown,
    maxPoints: number
): {quoted: string; cut: boolean; total: number} {
    const raw = typeof value === 'string' ? value : String(value ?? '?');
    const total = codePointCount(raw);
    // Two UTF-16 units per point is the most any point takes.
    const text = raw
        .slice(0, maxPoints * 2 + 16)
        .normalize('NFC')
        .replace(/\s+/gu, ' ')
        .trim();
    const points = Array.from(text);
    const shown = points.slice(0, maxPoints).join('');
    // Backslashes first, so a name that spells an escape cannot pass for one.
    const escaped = showHiddenCharacters(
        shown.replace(/\\/gu, '\\\\').replace(/"/gu, '\\"')
    );
    const cut = total > maxPoints || points.length > maxPoints;
    const tail = cut ? ` (cut; ${total} characters in total)` : '';
    return {quoted: `"${escaped}"${tail}`, cut, total};
}

/** Shown bare when plainly an id (hex, number), else quoted so agent text never reads as prompt */
export function promptIdentifier(value: unknown): string {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return String(value);
    }
    if (typeof value === 'string' && BARE_IDENTIFIER.test(value)) return value;
    return quoteForPrompt(value);
}
