export type GrafanaRole = 'Admin' | 'Editor' | 'Viewer';

export interface GrafanaProxyUser {
    username: string;
    displayName?: string;
    email?: string;
    organizationId?: string;
    role: GrafanaRole;
}

export interface GrafanaProxyConfig {
    timeoutMs: number;
    maxBytes: number;
    proxySecret?: string;
    user?: GrafanaProxyUser;
}
