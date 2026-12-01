/** A role only narrows (level ∩ RBAC ∩ role), never grants; names reuse persona keys */
import {MCP_ROLE_KEYS} from '@contracts/authzCatalog';

import type {
    McpRole,
    McpRoleSelection
} from '../types/aiAssistantMcpRoles.types';

/** Persona keys that are distinct MCP work slices; the key-minting UI offers exactly these */
export const MCP_ROLES = MCP_ROLE_KEYS;

/** Namespaces every role needs to orient itself, else the agent wastes budget on refusals */
const SHARED = [
    'device',
    'group',
    'location',
    'tag',
    'kind',
    'entity',
    'fleet',
    'fleetmap',
    'fleetsummary'
];

/** Per-role work slice, additive to SHARED; a filter not a grant; no-role keys reach all */
const ROLE_NAMESPACES: Record<McpRole, readonly string[]> = {
    // Puts hardware in and gets it talking.
    installer: [
        'addon',
        'ble',
        'bluassist',
        'blugw',
        'bthome',
        'cloud',
        'discovery',
        'eth',
        'firmware',
        'http',
        'matter',
        'mdns',
        'modbus',
        'mqtt',
        'ota',
        'shelly',
        'sys',
        'virtualdevice',
        'waitingroom',
        'wifi',
        'zigbee',
        'knx',
        'dali',
        'serial'
    ],
    // Runs the site day to day: what is on, what is wrong, what to do.
    operator: [
        'alert',
        'notification',
        'switch',
        'light',
        'cover',
        'thermostat',
        'trv',
        'fan',
        'camera',
        'presence',
        'presencezone',
        'sensor',
        'temperature',
        'humidity',
        'flood',
        'smoke',
        'illuminance',
        'dashboard',
        'analytics'
    ],
    // Money and reporting.
    manager: [
        'energy',
        'em',
        'em1',
        'emdata',
        'em1data',
        'devicepower',
        'tariff',
        'bill',
        'report',
        'reporttemplate',
        'analytics',
        'dashboard',
        'sensor'
    ],
    // Builds the things that act on their own.
    automation_admin: [
        'automation',
        'scopedautomation',
        'alert',
        'notification',
        'notification_policy',
        'schedule',
        'script',
        'webhook',
        'channel',
        'job',
        'kvs',
        'variables',
        'object',
        'message_text'
    ],
    // Reads the record. Deliberately no device or energy control surface.
    auditor: ['audit', 'authz_audit', 'permission', 'persona', 'policy', 'user']
};

/** Where a namespace belongs, for turning a refusal into a routing hint. */
export function roleOwningNamespace(namespace: string): McpRole | null {
    const wanted = namespace.trim().toLowerCase();
    for (const role of MCP_ROLES) {
        if (ROLE_NAMESPACES[role].includes(wanted)) return role;
    }
    return null;
}

/** Reads `mcp.role:<persona>` off a scoped key's audience. */
export function mcpRoleFromAudience(
    audience: string[] | undefined
): McpRoleSelection {
    if (!Array.isArray(audience)) return null;
    for (const raw of audience) {
        const value = String(raw).trim().toLowerCase();
        if (!value.startsWith('mcp.role:')) continue;
        const name = value.slice('mcp.role:'.length);
        const known = (MCP_ROLES as readonly string[]).includes(name);
        // An unknown role must not fall through to no role, or a typo would grant the full surface
        return known ? (name as McpRole) : 'invalid';
    }
    return null;
}

/** May this role touch this namespace? No role means no restriction. */
export function mcpRoleAllowsNamespace(
    role: McpRoleSelection,
    namespace: string
): boolean {
    if (role === null) return true;
    if (role === 'invalid') return false;
    const wanted = namespace.trim().toLowerCase();
    return SHARED.includes(wanted) || ROLE_NAMESPACES[role].includes(wanted);
}

/** The namespaces a role can reach, published so an agent need not probe. */
export function namespacesForRole(role: McpRoleSelection): string[] | null {
    if (role === null) return null;
    if (role === 'invalid') return [];
    return [...new Set([...SHARED, ...ROLE_NAMESPACES[role]])].sort();
}
