export function isValidLocale(value: string): boolean {
    try {
        return Intl.getCanonicalLocales(value).length > 0;
    } catch {
        return false;
    }
}
