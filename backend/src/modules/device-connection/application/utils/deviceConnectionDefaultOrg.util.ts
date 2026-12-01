// Empty means hidden; callers must say so loudly instead of skipping silently

export function normalizeIngressOrg(value: string): string | null {
    return value.length > 0 ? value : null;
}
