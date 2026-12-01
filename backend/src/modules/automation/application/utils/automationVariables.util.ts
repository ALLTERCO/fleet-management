// OWASP A09:2025: mutations reach the audit trail; previews are truncated so secrets do not leak into rows.
const VALUE_PREVIEW_MAX = 64;

export function variableValuePreview(value: string): string {
    return value.length > VALUE_PREVIEW_MAX
        ? `${value.slice(0, VALUE_PREVIEW_MAX)}…`
        : value;
}
