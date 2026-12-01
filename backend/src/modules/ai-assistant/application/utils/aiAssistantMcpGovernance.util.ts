import type {
    DeviceCommandSlot,
    McpLevel
} from '../types/aiAssistantMcpGovernance.types';
import type {
    AutomationBinding,
    RoutineRule,
    ValueSpec
} from '../types/aiAssistantMcpGovernanceAi.types';

const LEVEL_RANK: Record<McpLevel, number> = {read: 0, write: 1, full: 2};

export function levelAllowsWrite(level: McpLevel): boolean {
    return level !== 'read';
}

// Only 'full' reaches sensitive namespaces (credentials, firmware, backup, ...).
export function levelAllowsSensitive(level: McpLevel): boolean {
    return level === 'full';
}

// Only 'full' operates hardware; raw tunnels that cannot be previewed stay refused
export function levelAllowsDeviceControl(level: McpLevel): boolean {
    return level === 'full';
}

// Scope names the level: mcp:read, mcp:write, mcp:full; bare mcp is the safe read
export function mcpLevelFromAudience(
    audience: string[] | undefined
): McpLevel | null {
    if (!Array.isArray(audience)) return null;
    let best: McpLevel | null = null;
    for (const raw of audience) {
        const value = String(raw).trim().toLowerCase();
        const level: McpLevel | undefined =
            value === 'mcp'
                ? 'read'
                : value === 'mcp:read'
                  ? 'read'
                  : value === 'mcp:write'
                    ? 'write'
                    : value === 'mcp:full'
                      ? 'full'
                      : undefined;
        if (value.startsWith('mcp:') && !level) return null;
        if (!level) continue;
        // Several mcp scopes on one key resolve to the most permissive.
        if (best === null || LEVEL_RANK[level] > LEVEL_RANK[best]) best = level;
    }
    return best;
}

/** Where the MCP router is mounted. The one place this path is decided. */
export const MCP_MOUNT_PATH = '/mcp';

/** An MCP credential is valid only on the MCP endpoint; null path means not MCP */
function mcpCredentialAllows(
    audience: string[] | undefined,
    mcpPath: string | null
): boolean {
    if (!hasMcpAudience(audience)) return true;
    if (mcpPath === null) return false;
    return (
        mcpPath === MCP_MOUNT_PATH || mcpPath.startsWith(`${MCP_MOUNT_PATH}/`)
    );
}

/** HTTP: an MCP credential is confined to the MCP router's own paths. */
export function mcpCredentialAllowsHttpPath(
    audience: string[] | undefined,
    path: string
): boolean {
    return mcpCredentialAllows(audience, path);
}

/** Never MCP on client WebSocket: an mcp key would reach the full RPC surface unaudited */
export function mcpCredentialAllowsClientSocket(
    audience: string[] | undefined
): boolean {
    return mcpCredentialAllows(audience, null);
}

export function hasMcpAudience(audience: string[] | undefined): boolean {
    return (
        Array.isArray(audience) &&
        audience.some((raw) => {
            const value = String(raw).trim().toLowerCase();
            return value === 'mcp' || value.startsWith('mcp:');
        })
    );
}

const AUTOMATION_WRITES: Readonly<Record<string, AutomationBinding>> = {
    'automation.graph.create': 'graph',
    'automation.graph.update': 'graph',
    'automation.create': 'none',
    'automation.update': 'none',
    'automation.setenabled': ['flowId', 'enabled'],
    'scopedautomation.create': 'none',
    'scopedautomation.update': 'none',
    'scopedautomation.run': ['id']
};

/** Starts or changes an automation. Switching one off is not a start. */
export function isAutomationWrite(
    method: string,
    params: Record<string, unknown>
): boolean {
    const id = method.trim().toLowerCase();
    if (!(id in AUTOMATION_WRITES)) return false;
    return id !== 'automation.setenabled' || params.enabled === true;
}

/** How a remembered yes binds to this automation write, if it is one. */
export function automationApprovalBinding(
    method: string
): AutomationBinding | undefined {
    return AUTOMATION_WRITES[method.trim().toLowerCase()];
}

/** Automation writes that ask a human, published for fm_capabilities. */
export function automationWriteMethods(): string[] {
    return Object.keys(AUTOMATION_WRITES).sort();
}

export const bool: ValueSpec = {kind: 'bool'};

export const int = (min: number, max: number): ValueSpec => ({
    kind: 'int',
    min,
    max
});

export const text = (maxLength = 200, nullable = false): ValueSpec => ({
    kind: 'string',
    maxLength,
    nullable
});

const MAX_ROUTINE_DEVICES = 10;

const DEVICE_VALUES = {
    shellyID: text(120),
    shellyIDs: {
        kind: 'list',
        of: text(120),
        maxItems: MAX_ROUTINE_DEVICES
    },
    id: int(0, 1000)
} as const satisfies Record<string, ValueSpec>;

export const rgb: ValueSpec = {
    kind: 'list',
    of: int(0, 255),
    minItems: 3,
    maxItems: 3
};

// Only state-change params; toggle_after, transition and temp are excluded on purpose
export const deviceControl = (
    extra: Record<string, ValueSpec> = {}
): RoutineRule => ({
    values: {...DEVICE_VALUES, ...extra}
});

export const BRIGHTNESS = int(0, 100);

export const ID = int(0, 1_000_000);

export const idList: ValueSpec = {kind: 'list', of: ID, maxItems: 200};

function valueFits(value: unknown, spec: ValueSpec): boolean {
    if (spec.kind === 'bool') return typeof value === 'boolean';
    if (spec.kind === 'int') {
        return (
            typeof value === 'number' &&
            Number.isInteger(value) &&
            value >= spec.min &&
            value <= spec.max
        );
    }
    if (spec.kind === 'string') {
        if (value === null) return spec.nullable === true;
        return typeof value === 'string' && value.length <= spec.maxLength;
    }
    return (
        Array.isArray(value) &&
        value.length >= (spec.minItems ?? 0) &&
        value.length <= spec.maxItems &&
        value.every((item) => valueFits(item, spec.of))
    );
}

export function recordFits(
    record: unknown,
    specs: Readonly<Record<string, ValueSpec>>
): boolean {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
        return false;
    }
    return Object.entries(record).every(
        ([key, value]) =>
            Object.hasOwn(specs, key) && valueFits(value, specs[key])
    );
}

export function attributedMcpClient(
    clientId: string | undefined,
    audience: string[] | undefined
): string | undefined {
    if (!clientId || !Array.isArray(audience)) return undefined;
    return audience.includes(`mcp-client:${clientId}`) ? clientId : undefined;
}

/** Held by a command that is not counted: a Fleet method, or a store outage. */
export const UNCOUNTED_DEVICE_COMMAND: DeviceCommandSlot = {
    release: async () => {}
};
