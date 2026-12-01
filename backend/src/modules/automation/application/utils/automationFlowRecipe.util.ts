export function csv(values: readonly (string | number)[] | undefined): string {
    return (values ?? []).map(String).join(',');
}

export function splitCsv(value: unknown): string[] {
    return String(value ?? '')
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
}

export function readParams(value: unknown): Record<string, unknown> {
    try {
        const parsed = JSON.parse(String(value ?? '{}'));
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}
