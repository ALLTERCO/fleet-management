export const DEV_MODE_TOKEN_KEY = 'dev_mode_token';
export const DEV_MODE_USERNAME_KEY = 'dev_mode_username';
export const DEV_MODE_REFRESH_TOKEN_KEY = 'dev_mode_refresh_token';
export const DEV_MODE_STORAGE_KEYS: readonly string[] = [
    DEV_MODE_TOKEN_KEY,
    DEV_MODE_USERNAME_KEY,
    DEV_MODE_REFRESH_TOKEN_KEY
];

// Only a server in dev mode issues this token, so any other build must not
// trust a copy found in localStorage.
export function readDevModeToken(): string | null {
    if (!window.__FM_RUNTIME_CONFIG__?.devMode) return null;
    return localStorage.getItem(DEV_MODE_TOKEN_KEY);
}

export function purgeDevModeStorage(): void {
    localStorage.removeItem(DEV_MODE_TOKEN_KEY);
    localStorage.removeItem(DEV_MODE_USERNAME_KEY);
    localStorage.removeItem(DEV_MODE_REFRESH_TOKEN_KEY);
}
