// Refuses ordinary cross-site pages only: sandboxed frames send Origin: null too; the Partitioned cookie is the fix.

type DeviceGuiSocketOrigin = 'allowed' | 'refused';

function hostOf(value: string, scheme: 'https' | 'http'): string | null {
    try {
        return new URL(`${scheme}://${value}`).host.toLowerCase();
    } catch {
        return null;
    }
}

export function checkDeviceGuiSocketOrigin(
    origin: string | undefined,
    host: string | undefined,
    allowHttp: boolean
): DeviceGuiSocketOrigin {
    // No Origin: not a browser, and the session secret is HttpOnly.
    if (origin === undefined) return 'allowed';
    // The real GUI runs in a sandboxed frame, which sends the literal null.
    if (origin === 'null') return 'allowed';
    if (host === undefined) return 'refused';
    let parsed: URL;
    try {
        parsed = new URL(origin);
    } catch {
        return 'refused';
    }
    const schemeOk =
        parsed.protocol === 'https:' ||
        (allowHttp && parsed.protocol === 'http:');
    if (!schemeOk) return 'refused';
    const scheme = parsed.protocol === 'https:' ? 'https' : 'http';
    const requestHost = hostOf(host, scheme);
    return requestHost !== null && requestHost === parsed.host.toLowerCase()
        ? 'allowed'
        : 'refused';
}
