// Suggested locales match ZITADEL v4.19.4 apps/login/src/lib/i18n.ts; custom tags remain editable.
export const LOGIN_LANGUAGES = [
    'en',
    'de',
    'it',
    'es',
    'fr',
    'nl',
    'pl',
    'pt',
    'zh',
    'ru',
    'hu',
    'tr',
    'ja',
    'uk',
    'ar'
];

export interface LoginTextField {
    path: string[];
    group: string;
    label: string;
    value: string;
}

export function translationLabel(key: string): string {
    const words = key
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/[_-]/g, ' ');
    return words.charAt(0).toUpperCase() + words.slice(1);
}

export function parseLoginText(raw: string): Record<string, unknown> | null {
    try {
        const value: unknown = JSON.parse(raw);
        return value !== null &&
            typeof value === 'object' &&
            !Array.isArray(value)
            ? (value as Record<string, unknown>)
            : null;
    } catch {
        return null;
    }
}

export function loginTextFields(
    text: Record<string, unknown>
): LoginTextField[] {
    const fields: LoginTextField[] = [];
    function visit(value: Record<string, unknown>, path: string[]) {
        for (const [key, child] of Object.entries(value)) {
            const next = [...path, key];
            if (typeof child === 'string') {
                fields.push({
                    path: next,
                    group: next.length > 1 ? next[0] : '',
                    label: next
                        .slice(next.length > 1 ? 1 : 0)
                        .map(translationLabel)
                        .join(' / '),
                    value: child
                });
            } else if (
                child !== null &&
                typeof child === 'object' &&
                !Array.isArray(child)
            ) {
                visit(child as Record<string, unknown>, next);
            }
        }
    }
    visit(text, []);
    return fields;
}

export function updateLoginText(
    raw: string,
    path: string[],
    value: string
): string {
    const text = parseLoginText(raw);
    if (!text || !path.length) return raw;
    let target = text;
    for (const key of path.slice(0, -1)) {
        if (!Object.hasOwn(target, key)) return raw;
        const child = target[key];
        if (!child || typeof child !== 'object' || Array.isArray(child))
            return raw;
        target = child as Record<string, unknown>;
    }
    const key = path[path.length - 1];
    if (!Object.hasOwn(target, key) || typeof target[key] !== 'string')
        return raw;
    Object.defineProperty(target, key, {
        value,
        enumerable: true,
        configurable: true,
        writable: true
    });
    return JSON.stringify(text, null, 2);
}
