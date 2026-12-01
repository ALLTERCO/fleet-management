export function localReturnPath(raw: unknown): string | undefined {
    const candidate = Array.isArray(raw) ? raw[0] : raw;
    if (
        typeof candidate !== 'string' ||
        !candidate.startsWith('/') ||
        candidate.startsWith('//') ||
        candidate.includes('\\')
    )
        return;

    const url = new URL(candidate, window.location.origin);
    if (url.origin !== window.location.origin || url.pathname.startsWith('//'))
        return;
    return `${url.pathname}${url.search}${url.hash}`;
}

export function templateReturnPath(route = '/'): string | undefined {
    const base = import.meta.env.BASE_URL;
    if (!base.startsWith('/templates/')) return;
    return localReturnPath(`${base}${route.replace(/^\//, '')}`);
}
