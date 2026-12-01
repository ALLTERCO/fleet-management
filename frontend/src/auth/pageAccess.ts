import {
    ALERTS_PATH,
    AUTOMATIONS_PATH,
    DASHBOARDS_PATH,
    DEVICES_PATH,
    GRAPHS_PATH,
    NODE_RED_ENABLED,
    ORGANIZE_PATH,
    SETTINGS_PATH,
    WAITING_ROOM_PATH
} from '@/constants';

import type {ComponentName, CrudOperation} from '@/helpers/sharedInfo';

type PageGate = (access: PageAccessContext) => boolean;

type PagePattern = {
    path: string;
    type: 'exact' | 'section';
};

type PageRule = {
    matches(path: string): boolean;
    gate: PageGate;
    fallback: PageFallback;
};

type PageFallback = string | ((access: PageAccessContext) => string);

type PageRuleConfig = {
    pattern: PagePattern;
    gate: PageGate;
    fallback: PageFallback;
};

type ComponentGateConfig = {
    component: ComponentName;
    operation: CrudOperation;
};

type PageConfig = {
    path: string;
    gate: PageGate;
    fallback: PageFallback;
};

export const NO_ACCESS_PATH = '/no-permissions';
export const NODE_RED_PATH = '/automations/node-red';
const OPERATIONS_JOBS_PATH = '/operations/jobs';

export type PageAccessContext = {
    isAdmin: boolean;
    canAccessPlatformAdmin: boolean;
    canViewServerHealth: boolean;
    canManageAutomations: boolean;
    canManageOrganizationSettings: boolean;
    canReadPolicies: boolean;
    canViewAuditLog: boolean;
    hasGrafanaAccess: boolean;
    canPerformComponent(
        component: ComponentName,
        operation: CrudOperation
    ): boolean;
};

const SERVER_HEALTH_PAGES = [
    'overview',
    'activity',
    'device-ingest',
    'commands',
    'connections',
    'events',
    'runtime',
    'host',
    'database',
    'services',
    'control-panel'
].map((page) => `/settings/monitoring/${page}`);

const PAGE_RULES: readonly PageRule[] = [
    exactPage({
        path: '/settings/data',
        gate: organizationSettings(),
        fallback: SETTINGS_PATH
    }),
    exactPage({
        path: '/settings/users',
        gate: policiesRead(),
        fallback: SETTINGS_PATH
    }),
    exactPage({
        path: '/settings/user-groups',
        gate: policiesRead(),
        fallback: SETTINGS_PATH
    }),
    exactPage({
        path: '/settings/personas',
        gate: policiesRead(),
        fallback: SETTINGS_PATH
    }),
    exactPage({
        path: '/settings/authz-simulator',
        gate: platformAdminOnly(),
        fallback: SETTINGS_PATH
    }),
    exactPage({
        path: '/settings/branding',
        gate: organizationSettings(),
        fallback: SETTINGS_PATH
    }),
    // Credentials and certificates answer to canManageOrganizationSettings.
    sectionPage({
        path: '/settings/security',
        gate: organizationSettings(),
        fallback: SETTINGS_PATH
    }),
    exactPage({
        path: '/settings/plugins',
        gate: componentAccess({component: 'plugins', operation: 'read'}),
        fallback: SETTINGS_PATH
    }),
    exactPage({
        path: '/settings/configurations',
        gate: componentAccess({component: 'configurations', operation: 'read'}),
        fallback: SETTINGS_PATH
    }),
    // Same capability the backend checks before it mints an MCP key.
    exactPage({
        path: '/settings/connect-ai',
        gate: componentAccess({
            component: 'organizations',
            operation: 'update'
        }),
        fallback: SETTINGS_PATH
    }),
    // Energy and billing: money pages answer to reports, meter and repair
    // pages to devices, because that is what their RPCs ask for.
    exactPage({
        path: '/settings/energy/bill',
        gate: componentAccess({component: 'reports', operation: 'read'}),
        fallback: SETTINGS_PATH
    }),
    exactPage({
        path: '/settings/energy/tariffs',
        gate: componentAccess({component: 'reports', operation: 'read'}),
        fallback: SETTINGS_PATH
    }),
    exactPage({
        path: '/settings/energy/bills',
        gate: componentAccess({component: 'reports', operation: 'read'}),
        fallback: SETTINGS_PATH
    }),
    exactPage({
        path: '/settings/energy/carbon',
        gate: componentAccess({component: 'reports', operation: 'read'}),
        fallback: SETTINGS_PATH
    }),
    exactPage({
        path: '/settings/energy/meters',
        gate: componentAccess({component: 'devices', operation: 'read'}),
        fallback: SETTINGS_PATH
    }),
    exactPage({
        path: '/settings/energy/repair',
        gate: componentAccess({component: 'devices', operation: 'read'}),
        fallback: SETTINGS_PATH
    }),
    exactPage({
        path: '/settings/operations',
        gate: componentAccess({component: 'organizations', operation: 'read'}),
        fallback: SETTINGS_PATH
    }),
    exactPage({
        path: '/settings/identity-policies',
        gate: platformAdminOnly(),
        fallback: SETTINGS_PATH
    }),
    exactPage({
        path: '/settings/identity-smtp',
        gate: platformAdminOnly(),
        fallback: SETTINGS_PATH
    }),
    exactPage({
        path: '/settings/instance',
        gate: platformAdminOnly(),
        fallback: SETTINGS_PATH
    }),
    sectionPage({
        path: '/settings/alerts/channels',
        gate: componentAccess({component: 'notifications', operation: 'read'}),
        fallback: SETTINGS_PATH
    }),
    // Jobs answer to canViewAuthz; firmware and backups to device updates.
    sectionPage({
        path: OPERATIONS_JOBS_PATH,
        gate: organizationSettings(),
        fallback: operationsFallback
    }),
    sectionPage({
        path: '/operations/firmware',
        gate: componentAccess({component: 'devices', operation: 'update'}),
        fallback: operationsFallback
    }),
    sectionPage({
        path: '/operations/backups',
        gate: componentAccess({component: 'devices', operation: 'update'}),
        fallback: operationsFallback
    }),
    sectionPage({
        path: '/operations',
        gate: (access) => firstOperationsPage(access) !== null,
        fallback: firstAccessibleSection
    }),
    exactPage({
        path: '/settings/monitoring/audit-log',
        gate: auditRead(),
        fallback: firstAccessibleSection
    }),
    exactPage({
        path: '/settings/monitoring/troubleshoot',
        gate: auditRead(),
        fallback: firstAccessibleSection
    }),
    // Process-wide health answers to canReadServerHealth, which GetMe reports.
    ...SERVER_HEALTH_PAGES.map((path) =>
        exactPage({
            path,
            gate: serverHealth(),
            fallback: firstAccessibleSection
        })
    ),
    // Server logs filter per line; the page itself is for tenant admins.
    sectionPage({
        path: '/settings/monitoring',
        gate: adminOnly(),
        fallback: firstAccessibleSection
    }),
    sectionPage({
        path: DASHBOARDS_PATH,
        gate: componentAccess({component: 'dashboards', operation: 'read'}),
        fallback: firstAccessibleSection
    }),
    sectionPage({
        path: DEVICES_PATH,
        gate: componentAccess({component: 'devices', operation: 'read'}),
        fallback: firstAccessibleSection
    }),
    sectionPage({
        path: AUTOMATIONS_PATH,
        gate: componentAccess({component: 'actions', operation: 'read'}),
        fallback: automationsFallback
    }),
    sectionPage({
        path: NODE_RED_PATH,
        gate: nodeRedAccess(),
        fallback: automationsFallback
    }),
    sectionPage({
        path: WAITING_ROOM_PATH,
        gate: componentAccess({component: 'waiting_room', operation: 'read'}),
        fallback: firstAccessibleSection
    }),
    sectionPage({
        path: '/organize/groups',
        gate: componentAccess({component: 'groups', operation: 'read'}),
        fallback: firstAccessibleSection
    }),
    sectionPage({
        path: '/organize/locations',
        gate: componentAccess({component: 'locations', operation: 'read'}),
        fallback: firstAccessibleSection
    }),
    sectionPage({
        path: '/organize/tags',
        gate: componentAccess({component: 'tags', operation: 'read'}),
        fallback: firstAccessibleSection
    }),
    sectionPage({
        path: ORGANIZE_PATH,
        gate: organizeAccess(),
        fallback: firstAccessibleSection
    }),
    sectionPage({
        path: ALERTS_PATH,
        gate: componentAccess({component: 'alerts', operation: 'read'}),
        fallback: firstAccessibleSection
    }),
    sectionPage({
        path: GRAPHS_PATH,
        gate: grafanaAccess(),
        fallback: firstAccessibleSection
    })
];

export function redirectForPageAccess(
    path: string,
    access: PageAccessContext
): string | null {
    const rule = PAGE_RULES.find((candidate) => candidate.matches(path));
    if (!rule) return null;
    return rule.gate(access) ? null : resolveFallback(rule.fallback, access);
}

export function canAccessPage(
    path: string,
    access: PageAccessContext
): boolean {
    return redirectForPageAccess(path, access) === null;
}

export function redirectForAdminBundleAccess(
    baseUrl: string,
    access: Pick<PageAccessContext, 'isAdmin'>
): string | null {
    const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    return normalizedBase === '/admin/' && !access.isAdmin ? '/' : null;
}

export function resolveDefaultPage(access: PageAccessContext): string {
    return firstAccessibleSection(access);
}

const OPERATIONS_PAGES = [
    '/operations/firmware',
    '/operations/backups',
    OPERATIONS_JOBS_PATH
] as const;

export function firstOperationsPage(access: PageAccessContext): string | null {
    return OPERATIONS_PAGES.find((path) => canAccessPage(path, access)) ?? null;
}

// Node-RED answers to automation:update, the backend canManageAutomations rule.
export function firstAutomationsPage(access: PageAccessContext): string | null {
    if (canRead(access, 'actions')) return AUTOMATIONS_PATH;
    if (nodeRedAccess()(access)) return NODE_RED_PATH;
    return null;
}

function exactPage(config: PageConfig): PageRule {
    return pageRule({
        pattern: {path: config.path, type: 'exact'},
        gate: config.gate,
        fallback: config.fallback
    });
}

function sectionPage(config: PageConfig): PageRule {
    return pageRule({
        pattern: {path: config.path, type: 'section'},
        gate: config.gate,
        fallback: config.fallback
    });
}

function pageRule(config: PageRuleConfig): PageRule {
    return {
        gate: config.gate,
        fallback: config.fallback,
        matches: pageMatcher(config.pattern)
    };
}

function pageMatcher(pattern: PagePattern): (candidate: string) => boolean {
    return pattern.type === 'exact'
        ? (candidate) => candidate === pattern.path
        : (candidate) =>
              candidate === pattern.path ||
              candidate.startsWith(`${pattern.path}/`);
}

function adminOnly(): PageGate {
    return (access) => access.isAdmin;
}

function organizationSettings(): PageGate {
    return (access) => access.canManageOrganizationSettings;
}

function serverHealth(): PageGate {
    return (access) => access.canViewServerHealth;
}

function auditRead(): PageGate {
    return (access) => access.canViewAuditLog;
}

function componentAccess(config: ComponentGateConfig): PageGate {
    return (access) =>
        access.canPerformComponent(config.component, config.operation);
}

function policiesRead(): PageGate {
    return (access) => access.canReadPolicies;
}

function platformAdminOnly(): PageGate {
    return (access) => access.canAccessPlatformAdmin;
}

function organizeAccess(): PageGate {
    return (access) =>
        canRead(access, 'groups') ||
        canRead(access, 'locations') ||
        canRead(access, 'tags');
}

function nodeRedAccess(): PageGate {
    return (access) => NODE_RED_ENABLED && access.canManageAutomations;
}

function operationsFallback(access: PageAccessContext): string {
    return firstOperationsPage(access) ?? firstAccessibleSection(access);
}

function automationsFallback(access: PageAccessContext): string {
    return firstAutomationsPage(access) ?? firstAccessibleSection(access);
}

function grafanaAccess(): PageGate {
    return (access) => access.hasGrafanaAccess;
}

function canRead(access: PageAccessContext, component: ComponentName): boolean {
    return access.canPerformComponent(component, 'read');
}

function resolveFallback(
    fallback: PageFallback,
    access: PageAccessContext
): string {
    return typeof fallback === 'function' ? fallback(access) : fallback;
}

function firstAccessibleSection(access: PageAccessContext): string {
    const entries: Array<[string, PageGate]> = [
        [
            DASHBOARDS_PATH,
            componentAccess({component: 'dashboards', operation: 'read'})
        ],
        [
            DEVICES_PATH,
            componentAccess({component: 'devices', operation: 'read'})
        ],
        [
            WAITING_ROOM_PATH,
            componentAccess({component: 'waiting_room', operation: 'read'})
        ],
        [ORGANIZE_PATH, organizeAccess()],
        [ALERTS_PATH, componentAccess({component: 'alerts', operation: 'read'})]
    ];
    const section = entries.find(([, gate]) => gate(access))?.[0];
    return section ?? firstAutomationsPage(access) ?? NO_ACCESS_PATH;
}
