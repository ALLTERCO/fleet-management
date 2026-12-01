// Catalog is the single source of truth for method shapes

import * as fs from 'node:fs';
import * as path from 'node:path';

import {Injectable} from '@nestjs/common';

import {McpError} from '../../types/aiAssistantMcp.error.js';
import {requireDottedMethod} from '../../utils/ai/aiAssistantMcpPolicy.util.js';
import {
    levelAllowsDeviceControl,
    levelAllowsSensitive
} from '../../utils/aiAssistantMcpGovernance.util.js';
import {
    isSecretIssuingMethod,
    isSensitiveMethod
} from '../../utils/aiAssistantMcpGovernanceAi.util.js';
import {
    mcpRoleAllowsNamespace,
    roleOwningNamespace
} from '../../utils/aiAssistantMcpRoles.util.js';

import type {McpLevel} from '../../types/aiAssistantMcpGovernance.types';
import type {CatalogEntry} from '../../types/aiAssistantMcpPolicy.types';
import type {McpRoleSelection} from '../../types/aiAssistantMcpRoles.types';

// Cache on mtime (blocks the event loop otherwise), indexed by id instead of scanning 1249
interface LoadedCatalog {
    methods: CatalogEntry[];
    byId: ReadonlyMap<string, CatalogEntry>;
}

/** What the catalog readers need from the policy. */
interface CatalogLookup {
    readCatalog(): {methods: CatalogEntry[]};
    findCatalogEntry(method: string): CatalogEntry | undefined;
}

@Injectable()
export class McpPolicy implements CatalogLookup {
    // Four levels up from both src/modules/ai and dist/modules/ai.
    private static readonly API_CATALOG_PATH = path.resolve(
        __dirname,
        '../../../../../../..',
        'docs/generated/api-catalog.json'
    );

    private cached: {mtimeMs: number; catalog: LoadedCatalog} | null = null;

    public readCatalog(): {methods: CatalogEntry[]} {
        return this.loadCatalog();
    }

    /** Catalog lookup by lowercase method id. The only way to find an entry. */
    public findCatalogEntry(method: string): CatalogEntry | undefined {
        return this.loadCatalog().byId.get(method.trim().toLowerCase());
    }

    // Entry for an already-vetted method (plain Error: name checked upstream).
    public catalogEntry(method: string): CatalogEntry {
        const entry = this.findCatalogEntry(method);
        if (!entry) throw new Error(`Unknown method: ${method}`);
        return entry;
    }

    // Structural refusals apply at all levels, level gates by capability, role only narrows
    public resolveFmMethod(
        input: Record<string, unknown> | undefined,
        want: 'read' | 'write',
        level: McpLevel,
        role: McpRoleSelection = null
    ): string {
        const name = requireDottedMethod(input);
        const entry = this.findCatalogEntry(name);
        const tool = `fm_${want}`;
        if (!entry) {
            throw new McpError('method_not_found', `Unknown method: ${name}`, {
                tool
            });
        }
        this.assertReachable(entry, tool, level, role);
        this.assertAllowedAction(entry, tool, want, level);
        return entry.fullMethod;
    }

    // One write policy for prepare and confirm so confirm is no bypass
    public assertWritePolicy(
        input: Record<string, unknown> | undefined,
        level: McpLevel,
        role: McpRoleSelection = null
    ): string {
        return this.resolveFmMethod(input, 'write', level, role);
    }

    private loadCatalog(): LoadedCatalog {
        const {mtimeMs} = fs.statSync(McpPolicy.API_CATALOG_PATH);
        if (this.cached && this.cached.mtimeMs === mtimeMs)
            return this.cached.catalog;
        const text = fs.readFileSync(McpPolicy.API_CATALOG_PATH, 'utf8');
        const parsed = JSON.parse(text) as {methods: CatalogEntry[]};
        const catalog: LoadedCatalog = {
            methods: parsed.methods,
            byId: new Map(parsed.methods.map((m) => [m.id, m]))
        };
        this.cached = {mtimeMs, catalog};
        return catalog;
    }

    // The level and the role decide whether this key may reach the namespace.
    private assertReachable(
        entry: CatalogEntry,
        tool: string,
        level: McpLevel,
        role: McpRoleSelection
    ): void {
        if (
            entry.namespaceKind !== 'fleet-manager' &&
            !levelAllowsDeviceControl(level)
        ) {
            throw new McpError(
                'namespace_not_allowed',
                `${entry.fullMethod} is a device (Shelly firmware) method; only the 'full' level operates hardware`,
                {tool, method: entry.fullMethod}
            );
        }
        // Checked after the level: a role only narrows what the level permits
        if (!mcpRoleAllowsNamespace(role, entry.namespace)) {
            const owner = roleOwningNamespace(entry.namespace);
            throw new McpError(
                'namespace_not_allowed',
                owner
                    ? `${entry.fullMethod} belongs to the '${owner}' role; this key is scoped to '${role}'. Use a key for that role.`
                    : `${entry.fullMethod} is outside the '${role}' role's surface.`,
                {tool, method: entry.fullMethod}
            );
        }
        if (
            ['job.cancel', 'job.resume'].includes(
                entry.fullMethod.toLowerCase()
            ) &&
            ['backup', 'firmware', 'certificate', 'credential'].some(
                (namespace) => !mcpRoleAllowsNamespace(role, namespace)
            )
        ) {
            throw new McpError(
                'namespace_not_allowed',
                'Job controls require access to all controlled job namespaces',
                {tool, method: entry.fullMethod}
            );
        }
    }

    // Structural, sensitivity and read/write refusals for a reachable method.
    private assertAllowedAction(
        entry: CatalogEntry,
        tool: string,
        want: 'read' | 'write',
        level: McpLevel
    ): void {
        if (entry.escapeHatch || entry.safety.effectDependsOnInput) {
            throw new McpError(
                entry.escapeHatch ? 'escape_hatch' : 'effect_depends_on_input',
                `${entry.fullMethod} is a raw escape hatch, not allowed via ${tool}`,
                {tool, method: entry.fullMethod}
            );
        }
        // Sensitive namespaces need 'full'; below that refused, reads included
        if (
            isSensitiveMethod(entry.namespace, entry.id) &&
            !levelAllowsSensitive(level)
        ) {
            const verb = want === 'write' ? 'writable' : 'readable';
            throw new McpError(
                'sensitive_namespace',
                `${entry.fullMethod} is sensitive; only the 'full' level is ${verb} here`,
                {tool, method: entry.fullMethod}
            );
        }
        if (isSecretIssuingMethod(entry.fullMethod)) {
            throw new McpError(
                'issues_secret',
                `${entry.fullMethod} hands out a secret; create keys in the Fleet UI`,
                {tool, method: entry.fullMethod}
            );
        }
        if (want === 'read' && !entry.safety.readOnlyHint) {
            throw new McpError(
                'method_not_read_only',
                `${entry.fullMethod} is not read-only; use fm_write`,
                {tool, method: entry.fullMethod}
            );
        }
        if (want === 'write' && entry.safety.readOnlyHint) {
            throw new McpError(
                'method_not_write',
                `${entry.fullMethod} is not a write; use fm_read`,
                {tool, method: entry.fullMethod}
            );
        }
    }
}
