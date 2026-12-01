// Reads the secret-looking names and value starts around a separator in log text. Pure.

// A name is the run of word characters, dots and dashes just before a = or :
// (JSON puts a quote and a colon after it; spaces may sit before the separator).
// Read backwards from the separator, so the text is scanned once and no regex
// is tried at each word.
const NAME_MAX = 64;
const SEPARATOR_GAP_MAX = 4;
// A JSON string inside a JSON string escapes its quotes with up to three backslashes.
export const ESCAPE_MAX = 3;

function isNameChar(code: number): boolean {
    return (
        (code >= 97 && code <= 122) || // a-z
        (code >= 65 && code <= 90) || // A-Z
        (code >= 48 && code <= 57) || // 0-9
        code === 95 || // _
        code === 46 || // .
        code === 45 // -
    );
}

function isNameStart(code: number): boolean {
    return (
        (code >= 97 && code <= 122) || (code >= 65 && code <= 90) || code === 95
    );
}

// Spaces and tabs just before the separator, then the end of the name.
function nameEnd(text: string, at: number): number {
    let end = at;
    let gap = 0;
    while (
        end > 0 &&
        gap < SEPARATOR_GAP_MAX &&
        (text.charCodeAt(end - 1) === 32 || text.charCodeAt(end - 1) === 9)
    ) {
        end--;
        gap++;
    }
    return end;
}

function isQuote(code: number): boolean {
    return code === 34 || code === 39;
}

// A JSON key: its name is closed by a quote, escaped or not.
export function keyIsQuoted(text: string, at: number): boolean {
    const end = nameEnd(text, at);
    return end > 0 && isQuote(text.charCodeAt(end - 1));
}

// The name that ends right before the separator at `at`, or '' when there is none.
// A key inside a JSON string reads name, backslash, quote (password\":).
export function nameBefore(text: string, at: number): string {
    let end = nameEnd(text, at);
    if (end > 0 && isQuote(text.charCodeAt(end - 1))) {
        end--;
        let slashes = 0;
        while (
            end > 0 &&
            slashes < ESCAPE_MAX &&
            text.charCodeAt(end - 1) === 92
        ) {
            end--;
            slashes++;
        }
    }
    let start = end;
    while (
        start > 0 &&
        end - start <= NAME_MAX &&
        isNameChar(text.charCodeAt(start - 1))
    ) {
        start--;
    }
    if (start === end || end - start > NAME_MAX) return '';
    return isNameStart(text.charCodeAt(start)) ? text.slice(start, end) : '';
}

// Where the value starts: past the separator and up to four spaces.
export function valueStart(text: string, separatorAt: number): number {
    let at = separatorAt + 1;
    let gap = 0;
    while (
        gap < SEPARATOR_GAP_MAX &&
        (text.charCodeAt(at) === 32 || text.charCodeAt(at) === 9)
    ) {
        at++;
        gap++;
    }
    return at;
}
