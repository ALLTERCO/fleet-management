import {IS_CLIENT_BUILD} from '@build-mode';

export function browserUiKey(): string {
    if (!IS_CLIENT_BUILD) return 'fleet';
    const id: unknown = import.meta.env.VITE_TEMPLATE_ID;
    return typeof id === 'string' &&
        /^[a-z0-9][a-z0-9-]{0,63}$/.test(id) &&
        id !== 'all'
        ? `template:${id}`
        : 'unknown';
}

export function formatBrowserUiIdentity(key: string): string {
    if (key === 'fleet') return 'Fleet Manager';
    return key.startsWith('template:')
        ? `Template: ${key.slice(9)}`
        : 'Unknown template';
}

export function browserUiIdentity(): string {
    return formatBrowserUiIdentity(browserUiKey());
}
