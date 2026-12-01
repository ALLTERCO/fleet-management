// Fail-closed: only listed methods pass (case-insensitive), a bad list denies all; "*" opts into full access.
export function isMethodAllowed(allowlist: unknown, method: unknown): boolean {
    if (typeof method !== 'string' || method.length === 0) return false;
    if (!Array.isArray(allowlist)) return false;
    const allowed = new Set(
        allowlist
            .filter((entry): entry is string => typeof entry === 'string')
            .map((entry) => entry.toLowerCase())
    );
    if (allowed.has('*')) return true;
    return allowed.has(method.toLowerCase());
}
