// Must equal the cacheName of the html-navigation rule in vite.config.ts.
export const NAVIGATION_CACHE_NAME = 'html-navigation';

// Pages cached for offline use belong to the account that opened them.
export async function clearNavigationCache(): Promise<void> {
    if (typeof caches === 'undefined') return;
    try {
        const names = await caches.keys();
        if (names.includes(NAVIGATION_CACHE_NAME)) {
            await caches.delete(NAVIGATION_CACHE_NAME);
        }
    } catch {
        // Cache Storage can be blocked (private mode, plain HTTP); nothing to clear then.
    }
}
