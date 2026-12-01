import type {user_t} from '../../../rpc/types';

export function userIdentityChanged(prev: user_t, next: user_t): boolean {
    if (prev.username !== next.username) return true;
    if (prev.userId !== next.userId) return true;
    if (prev.group !== next.group) return true;
    if (prev.organizationId !== next.organizationId) return true;
    if (prev.mfaPresent !== next.mfaPresent) return true;
    if (prev.enabled !== next.enabled) return true;
    if (prev.isPlatformAdmin !== next.isPlatformAdmin) return true;
    if (prev.tenantPinned !== next.tenantPinned) return true;
    if (prev.permissions.length !== next.permissions.length) return true;
    for (let i = 0; i < prev.permissions.length; i++) {
        if (prev.permissions[i] !== next.permissions[i]) return true;
    }
    // Set-equality semantics: same roles, order-insensitive.
    const prevSet = new Set(prev.roles ?? []);
    const nextSet = new Set(next.roles ?? []);
    if (prevSet.size !== nextSet.size) return true;
    for (const r of nextSet) if (!prevSet.has(r)) return true;
    return false;
}

/** The browser notice that authz changed for every connection of one scope. */
export function scopeAuthChangedNotice(scopeId: string): string {
    return JSON.stringify({
        method: 'NotifyAuthChanged',
        params: {tenantId: scopeId}
    });
}
