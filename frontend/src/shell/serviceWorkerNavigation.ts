// Workbox copies this function's source into the service worker, so it must not reference anything outside its body.
export function isCacheableSpaNavigation({
    request,
    url
}: {
    request: Pick<Request, 'mode'>;
    url: Pick<URL, 'pathname'>;
}): boolean {
    return (
        request.mode === 'navigate' &&
        ![
            /^\/api/,
            /^\/health/,
            /^\/rpc/,
            /^\/node-red/,
            /^\/grafana/,
            /^\/alexa/,
            /^\/media/,
            /^\/uploads/,
            // Zitadel OIDC must reach the server, never the SW cache.
            /^\/oauth\//,
            /^\/oidc\//,
            /^\/ui\//,
            /^\/\.well-known\//,
            // Owned by the backend: operator, health and machine endpoints.
            /^\/version/,
            /^\/metrics/,
            /^\/mcp/,
            /^\/llms\.txt/,
            /^\/automation-hooks/,
            /^\/admin/,
            /^\/auth\/login_flow/,
            // A file extension means a static asset, as on the backend.
            /\.\w+$/
        ].some((re) => re.test(url.pathname))
    );
}
