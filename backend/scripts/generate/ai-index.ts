// AI-facing index for generated contracts and stable docs.

import * as fs from 'node:fs';
import * as path from 'node:path';

import {
    GENERATED_DIR,
    mdEscape,
    provenanceHeader,
    REPO_ROOT,
    relPath
} from './_shared.js';

interface AiIndexResource {
    id: string;
    path: string;
    audience: 'ai-agents' | 'api-consumers' | 'frontend-agents' | 'operators';
    kind: 'generated-contract' | 'generated-inventory' | 'stable-doc';
    format: 'json' | 'markdown' | 'typescript';
    role: string;
    aiUse: string;
    readFirst: boolean;
}

interface AiIndexSurface {
    id: string;
    role: string;
    sourceOfTruth: string;
    useFor: string;
    avoidFor: string;
}

interface AiIndexMcpResource {
    uri: string;
    source: string;
    role: string;
    safeMode: 'read-only' | 'read-write-deferred';
}

interface AiIndexMcpSearchResource {
    id: string;
    source: string;
    role: string;
}

export interface AiIndex {
    generator: 'ai-index';
    version: 1;
    summary: {
        purpose: string;
        rule: string;
        mcpStatus: string;
    };
    surfaces: AiIndexSurface[];
    resources: AiIndexResource[];
    mcpResources: AiIndexMcpResource[];
    mcpSearchResources: AiIndexMcpSearchResource[];
    workflows: Array<{
        task: string;
        read: string[];
        reason: string;
    }>;
}

interface ResourceInput {
    id: string;
    rel: string;
    audience: AiIndexResource['audience'];
    kind: AiIndexResource['kind'];
    format: AiIndexResource['format'];
    role: string;
    aiUse: string;
    readFirst?: boolean;
}

const ROOT_LLMS_PATH = path.join(REPO_ROOT, 'llms.txt');

const RESOURCE_INPUTS: ResourceInput[] = [
    {
        id: 'ai-index',
        rel: 'docs/generated/ai-index.json',
        audience: 'ai-agents',
        kind: 'generated-contract',
        format: 'json',
        role: 'Small map of AI-readable docs and generated contracts.',
        aiUse: 'Start here before reading large generated files.',
        readFirst: true
    },
    {
        id: 'openapi',
        rel: 'docs/generated/api.openapi.json',
        audience: 'api-consumers',
        kind: 'generated-contract',
        format: 'json',
        role: 'OpenAPI 3.1 contract for the backend RPC surface.',
        aiUse: 'Use for exact params, responses, operation ids, and Scalar/MCP API tooling.',
        readFirst: true
    },
    {
        id: 'api-catalog',
        rel: 'docs/generated/api-catalog.json',
        audience: 'ai-agents',
        kind: 'generated-contract',
        format: 'json',
        role: 'Agent-facing method catalog: namespaceKind, descriptions, schemas, permissions, safety hints, recommended Host SDK wrappers.',
        aiUse: 'Use get_api_method (MCP) for one method; read this file only for bulk analysis.',
        readFirst: true
    },
    {
        id: 'host-contract',
        rel: 'frontend/src/shell/template-host/generated/contract.ts',
        audience: 'frontend-agents',
        kind: 'generated-contract',
        format: 'typescript',
        role: 'Typed Host SDK method contract for template and multi-UI code.',
        aiUse: 'Use when building UI/template calls so the UI depends on the host layer, not raw backend details.',
        readFirst: true
    },
    {
        id: 'host-sdk',
        rel: 'frontend/src/shell/template-host/index.ts',
        audience: 'frontend-agents',
        kind: 'stable-doc',
        format: 'typescript',
        role: 'Host SDK public entrypoint exposed to templates and alternate UIs.',
        aiUse: 'Use to discover the supported UI-facing domains and helpers.',
        readFirst: true
    },
    {
        id: 'host-method-metadata',
        rel: 'frontend/src/shell/template-host/generated/method-metadata.ts',
        audience: 'frontend-agents',
        kind: 'generated-contract',
        format: 'typescript',
        role: 'SDK-side per-method metadata: namespaceKind, risk flags, recommended wrapper, escape hatches.',
        aiUse: 'Use in UI code via the HOST_METHOD_METADATA export to pick safe calls without leaving @host.'
    },
    {
        id: 'host-sdk-index',
        rel: 'docs/generated/host-sdk-index.json',
        audience: 'frontend-agents',
        kind: 'generated-inventory',
        format: 'json',
        role: 'Generated index of Host SDK modules, exports, and RPC bridge usage.',
        aiUse: 'Use to find the right @host domain before touching UI/template code.',
        readFirst: true
    },
    {
        id: 'ai-and-mcp-reference',
        rel: 'docs/reference/ai-and-mcp.md',
        audience: 'ai-agents',
        kind: 'stable-doc',
        format: 'markdown',
        role: 'Short AI/MCP entrypoint with Host SDK rules and common UI flows.',
        aiUse: 'Use before UI, docs, or MCP work so agents follow the right contract layer.',
        readFirst: true
    },
    {
        id: 'deployment-guide',
        rel: 'deploy/public/deployment.md',
        audience: 'operators',
        kind: 'stable-doc',
        format: 'markdown',
        role: 'Fleet Manager deploy-public.sh install, update, environment, and flag guide.',
        aiUse: 'Use for Fleet Manager install/deploy commands and deploy-public.sh parameters.',
        readFirst: true
    },
    {
        id: 'separate-ui-host-sdk-guide',
        rel: 'docs/reference/separate-ui-host-sdk.md',
        audience: 'frontend-agents',
        kind: 'stable-doc',
        format: 'markdown',
        role: 'Guide for template UIs and fully separate UIs using Fleet Manager.',
        aiUse: 'Use before building a separate UI, a template UI, or a Host SDK adapter.',
        readFirst: true
    },
    {
        id: 'deploy-reference',
        rel: 'docs/public/reference/deploy-public-reference.md',
        audience: 'operators',
        kind: 'stable-doc',
        format: 'markdown',
        role: 'deploy-public.sh commands, flags, TLS, update and rollback reference.',
        aiUse: 'Use after the deployment guide when deploy behavior needs deeper explanation.'
    },
    {
        id: 'rpc-inventory',
        rel: 'docs/generated/backend-rpc-inventory.json',
        audience: 'ai-agents',
        kind: 'generated-inventory',
        format: 'json',
        role: 'Backend component and RPC inventory.',
        aiUse: 'Use to find backend owners, permissions, source locations, and callable methods.'
    },
    {
        id: 'http-inventory',
        rel: 'docs/generated/backend-http-inventory.json',
        audience: 'ai-agents',
        kind: 'generated-inventory',
        format: 'json',
        role: 'HTTP route and middleware inventory.',
        aiUse: 'Use to verify route shapes, auth middleware, and served static/API endpoints.'
    },
    {
        id: 'ws-inventory',
        rel: 'docs/generated/backend-ws-inventory.json',
        audience: 'ai-agents',
        kind: 'generated-inventory',
        format: 'json',
        role: 'WebSocket upgrade path and handler inventory.',
        aiUse: 'Use to check WS paths, handlers, and payload caps.'
    },
    {
        id: 'events',
        rel: 'docs/generated/backend-event-inventory.json',
        audience: 'ai-agents',
        kind: 'generated-inventory',
        format: 'json',
        role: 'Backend event emission inventory.',
        aiUse: 'Use when adding or wiring event contracts.'
    },
    {
        id: 'frontend-backend-dependencies',
        rel: 'docs/generated/frontend-backend-dependencies.json',
        audience: 'frontend-agents',
        kind: 'generated-inventory',
        format: 'json',
        role: 'Frontend calls into backend RPC/HTTP/direct device surfaces.',
        aiUse: 'Use to find existing UI callers before changing a backend contract.'
    },
    {
        id: 'auth-matrix',
        rel: 'docs/generated/transport-auth-matrix.json',
        audience: 'ai-agents',
        kind: 'generated-inventory',
        format: 'json',
        role: 'Transport and authorization matrix.',
        aiUse: 'Use to check public/admin/permission boundaries before exposing a surface.'
    },
    {
        id: 'entity-capabilities',
        rel: 'docs/generated/entity-capabilities.json',
        audience: 'frontend-agents',
        kind: 'generated-inventory',
        format: 'json',
        role: 'Entity type capability and action inventory.',
        aiUse: 'Use to drive component/action UI without duplicating entity rules.'
    },
    {
        id: 'embedded-apps-api',
        rel: 'docs/generated/embedded-apps-api.json',
        audience: 'ai-agents',
        kind: 'generated-inventory',
        format: 'json',
        role: 'Node-RED Admin API + Grafana API (proxied) with create/update/delete examples.',
        aiUse: 'Use to provision Node-RED flows or Grafana dashboards via the FM proxy; live /api/docs/embedded-apps lists only enabled add-ons.'
    },
    {
        id: 'doc-drift-report',
        rel: 'docs/generated/doc-drift-report.md',
        audience: 'ai-agents',
        kind: 'generated-inventory',
        format: 'markdown',
        role: 'Compares stable docs against generated backend inventories.',
        aiUse: 'Use to detect stale handwritten docs.'
    },
    {
        id: 'docs-readme',
        rel: 'docs/public/README.md',
        audience: 'ai-agents',
        kind: 'stable-doc',
        format: 'markdown',
        role: 'Map of the public documentation.',
        aiUse: 'Use to find the right public guide or reference.',
        readFirst: true
    }
];

const SURFACES: AiIndexSurface[] = [
    {
        id: 'backend-rpc-describe',
        role: 'Backend source of truth.',
        sourceOfTruth: 'backend/src/types/api/*_DESCRIBE',
        useFor: 'RPC params, responses, permissions, generated OpenAPI, generated Host SDK contract.',
        avoidFor: 'UI layout and template-specific convenience APIs.'
    },
    {
        id: 'host-sdk',
        role: 'UI-facing source of truth for templates and alternate UIs.',
        sourceOfTruth:
            'frontend/src/shell/template-host/* + frontend/src/shell/template-host/generated/contract.ts',
        useFor: 'Multi-UI/template calls, typed frontend helpers, domain-level UI behavior.',
        avoidFor: 'Changing backend API contracts directly.'
    },
    {
        id: 'scalar-openapi',
        role: 'Human/API-tooling reference.',
        sourceOfTruth: 'docs/generated/api.openapi.json',
        useFor: 'Scalar docs, OpenAPI clients, future OpenAPI-backed MCP execution.',
        avoidFor:
            'Repo architecture, frontend call ownership, or internal plans.'
    },
    {
        id: 'local-docs-mcp',
        role: 'Read-only AI retrieval layer.',
        sourceOfTruth:
            'docs/generated/ai-index.json + generated inventories + stable docs',
        useFor: 'Read-only doc search and exact contract lookup.',
        avoidFor: 'Unreviewed write/API execution.'
    }
];

function resource(input: ResourceInput): AiIndexResource {
    return {
        id: input.id,
        path: input.rel,
        audience: input.audience,
        kind: input.kind,
        format: input.format,
        role: input.role,
        aiUse: input.aiUse,
        readFirst: input.readFirst === true
    };
}

// The searchable task docs, each with a uri so it can also be READ. They used
// to be searchable only: an agent got a 420-character snippet of the one file
// that explains prepare/confirm and had no way to open the rest of it.
// Declared once here and folded into mcpResources below, so the two lists
// cannot drift apart.
function mcpSearchResourceDefs(): (AiIndexMcpSearchResource & {
    uri: string;
})[] {
    return [
        {
            id: 'ai-and-mcp-reference',
            uri: 'fm://docs/ai-and-mcp',
            source: 'docs/reference/ai-and-mcp.md',
            role: 'MCP and Host SDK entrypoint.'
        },
        {
            id: 'ai-mcp-operations',
            uri: 'fm://docs/ai-mcp-operations',
            source: 'docs/reference/ai-mcp-operations.md',
            role: 'Governed MCP operation workflow.'
        },
        {
            id: 'separate-ui-host-sdk-guide',
            uri: 'fm://docs/separate-ui-host-sdk',
            source: 'docs/reference/separate-ui-host-sdk.md',
            role: 'Separate UI and template Host SDK guide.'
        },
        {
            id: 'deployment-guide',
            uri: 'fm://docs/deployment',
            source: 'deploy/public/deployment.md',
            role: 'Public installation and deployment guide.'
        },
        {
            id: 'deploy-reference',
            uri: 'fm://docs/deploy-reference',
            source: 'docs/public/reference/deploy-public-reference.md',
            role: 'Deployment architecture reference.'
        },
        {
            id: 'docs-readme',
            uri: 'fm://docs/readme',
            source: 'docs/public/README.md',
            role: 'Public documentation map.'
        },
        {
            id: 'doc-drift-report',
            uri: 'fm://docs/doc-drift-report',
            source: 'docs/generated/doc-drift-report.md',
            role: 'Generated documentation drift report.'
        }
    ];
}

function mcpResources(): AiIndexMcpResource[] {
    return [
        {
            uri: 'fm://docs/ai-index',
            source: 'docs/generated/ai-index.json',
            role: 'Small resource map for agents.',
            safeMode: 'read-only'
        },
        {
            uri: 'fm://api/openapi',
            source: 'docs/generated/api.openapi.json',
            role: 'OpenAPI contract for Scalar/OpenAPI tools.',
            safeMode: 'read-only'
        },
        {
            uri: 'fm://api/rpc-inventory',
            source: 'docs/generated/backend-rpc-inventory.json',
            role: 'RPC method/source/permission lookup.',
            safeMode: 'read-only'
        },
        {
            uri: 'fm://api/api-catalog',
            source: 'docs/generated/api-catalog.json',
            role: 'Agent-facing method catalog with namespaceKind, safety hints, and Host SDK wrappers.',
            safeMode: 'read-only'
        },
        {
            uri: 'fm://ui/host-contract',
            source: 'docs/generated/host-contract.ts',
            role: 'Typed Host SDK contract for multi-UI work.',
            safeMode: 'read-only'
        },
        {
            uri: 'fm://ui/host-sdk-index',
            source: 'docs/generated/host-sdk-index.json',
            role: 'Host SDK module/export lookup for multi-UI work.',
            safeMode: 'read-only'
        },
        {
            uri: 'fm://ui/frontend-backend-dependencies',
            source: 'docs/generated/frontend-backend-dependencies.json',
            role: 'Find UI callers before backend changes.',
            safeMode: 'read-only'
        },
        {
            uri: 'fm://auth/transport-matrix',
            source: 'docs/generated/transport-auth-matrix.json',
            role: 'Authorization and transport boundary lookup.',
            safeMode: 'read-only'
        },
        {
            uri: 'fm://api/embedded-apps',
            source: 'docs/generated/embedded-apps-api.json',
            role: 'Node-RED + Grafana proxied API (create/update/delete flows and dashboards).',
            safeMode: 'read-only'
        },
        {
            uri: 'fm://api/execute',
            source: 'docs/generated/api.openapi.json',
            role: 'Future controlled API execution through OpenAPI/Scalar MCP.',
            safeMode: 'read-write-deferred'
        },
        // The task docs. Same list the search corpus uses, so a doc an agent
        // can find is always a doc it can open.
        ...mcpSearchResourceDefs().map(({uri, source, role}) => ({
            uri,
            source,
            role,
            safeMode: 'read-only' as const
        }))
    ];
}

function mcpSearchResources(): AiIndexMcpSearchResource[] {
    return mcpSearchResourceDefs().map(({id, source, role}) => ({
        id,
        source,
        role
    }));
}

function workflows(): AiIndex['workflows'] {
    return [
        {
            task: 'Build or change UI/template code',
            read: [
                'separate-ui-host-sdk-guide',
                'host-sdk',
                'host-sdk-index',
                'host-contract',
                'frontend-backend-dependencies'
            ],
            reason: 'The Host SDK is the stable UI-facing layer; raw backend RPC is lower level.'
        },
        {
            task: 'Install or deploy Fleet Manager',
            read: [
                'deployment-guide',
                'deploy-reference',
                'ai-and-mcp-reference'
            ],
            reason: 'The deploy docs define deploy-public.sh commands, flags, environments, modes, and routing behavior.'
        },
        {
            task: 'Change backend RPC contract',
            read: ['api-catalog', 'rpc-inventory', 'openapi', 'auth-matrix'],
            reason: 'Backend contract changes must preserve params, responses, and permission boundaries.'
        },
        {
            task: 'Find existing callers',
            read: ['frontend-backend-dependencies', 'rpc-inventory'],
            reason: 'Caller lookup prevents breaking existing frontend flows.'
        },
        {
            task: 'Prepare MCP context',
            read: [
                'ai-and-mcp-reference',
                'ai-index',
                'api-catalog',
                'openapi',
                'rpc-inventory',
                'deployment-guide',
                'host-contract'
            ],
            reason: 'Use read-only resources for context, then authenticated live tools for governed Fleet Manager operations.'
        }
    ];
}

export function generate(): AiIndex {
    return {
        generator: 'ai-index',
        version: 1,
        summary: {
            purpose:
                'Route AI agents to the smallest correct source of truth before reading large generated files.',
            rule: 'Use Host SDK for UI/multi-UI work; use backend RPC/OpenAPI for backend/API contracts.',
            mcpStatus:
                'Fleet Manager MCP provides local read-only documentation over stdio and authenticated, governed operations through POST /mcp on a running instance.'
        },
        surfaces: SURFACES,
        resources: RESOURCE_INPUTS.map(resource),
        mcpResources: mcpResources(),
        mcpSearchResources: mcpSearchResources(),
        workflows: workflows()
    };
}

function renderResources(resources: AiIndexResource[]): string[] {
    const rows = ['| ID | Path | Use |', '|---|---|---|'];
    for (const item of resources) {
        rows.push(
            `| \`${mdEscape(item.id)}\` | \`${mdEscape(item.path)}\` | ${mdEscape(item.aiUse)} |`
        );
    }
    return rows;
}

function renderSurfaces(surfaces: AiIndexSurface[]): string[] {
    const rows = ['| Surface | Use For | Avoid For |', '|---|---|---|'];
    for (const item of surfaces) {
        rows.push(
            `| \`${mdEscape(item.id)}\` | ${mdEscape(item.useFor)} | ${mdEscape(item.avoidFor)} |`
        );
    }
    return rows;
}

export function renderMarkdown(index: AiIndex): string {
    return [
        provenanceHeader('AI Context Index', [
            'backend/scripts/generate/ai-index.ts',
            'docs/generated/*.json',
            'frontend/src/shell/template-host/'
        ]),
        '## Rule',
        '',
        index.summary.rule,
        '',
        '## Contract Surfaces',
        '',
        ...renderSurfaces(index.surfaces),
        '',
        '## Read First',
        '',
        ...renderResources(index.resources.filter((item) => item.readFirst)),
        '',
        '## Generated Resources',
        '',
        ...renderResources(index.resources.filter((item) => !item.readFirst)),
        '',
        '## Recommended MCP Resources',
        '',
        '| URI | Source | Mode | Role |',
        '|---|---|---|---|',
        ...index.mcpResources.map(
            (item) =>
                `| \`${mdEscape(item.uri)}\` | \`${mdEscape(item.source)}\` | ${item.safeMode} | ${mdEscape(item.role)} |`
        ),
        '',
        '## MCP Search Corpus',
        '',
        '| ID | Source | Role |',
        '|---|---|---|',
        ...index.mcpSearchResources.map(
            (item) =>
                `| \`${mdEscape(item.id)}\` | \`${mdEscape(item.source)}\` | ${mdEscape(item.role)} |`
        ),
        '',
        '## Workflows',
        '',
        ...index.workflows.flatMap((item) => [
            `### ${item.task}`,
            '',
            `Read: ${item.read.map((id) => `\`${id}\``).join(', ')}`,
            '',
            item.reason,
            ''
        ])
    ].join('\n');
}

interface LlmsLink {
    title: string;
    path: string;
    note?: string;
    // Repo file the export copies to `path`, when the two differ.
    source?: string;
}

interface LlmsSection {
    heading: string;
    links: LlmsLink[];
}

// Every server serves this exact file without login, SaaS included, so it
// must stay true everywhere and never hold version, host, add-on or tenant data.
// Links are absolute to the default branch (llmstxt.org), never a release tag.
export const LLMS_PUBLIC_BASE =
    'https://raw.githubusercontent.com/ALLTERCO/fleet-management/main';

const LLMS_SUMMARY = [
    '> Service for managing fleets of Shelly Gen2+ (Plus, Pro, Mini) and Wall',
    '> Display devices. Devices connect out to it over WebSocket. It has live',
    '> monitoring and control, alerts, energy and environment dashboards and',
    '> reports, device settings, firmware updates, role-based access, plugins, an',
    '> MCP endpoint for AI tools, and an HTTP and WebSocket API.'
];

const LLMS_NOTES = [
    'Every Fleet Manager server serves its API docs at `/api/docs` and the OpenAPI',
    'file at `/api/docs/openapi.json`, both behind login. They are the source of',
    'truth for that server.',
    'To look up one method, use the MCP tool `get_api_method` or `/api/docs`.',
    'The OpenAPI file and the full API reference are too large to read whole.'
];

export const LLMS_SECTIONS: LlmsSection[] = [
    {
        heading: 'Run your own server',
        links: [
            {
                title: 'README',
                path: 'README.md',
                source: 'deploy/public/README.md',
                note: 'what it is, requirements, quick start'
            },
            {
                title: 'Deployment guide',
                path: 'docs/deployment.md',
                source: 'deploy/public/deployment.md',
                note: 'install, upgrade, backup, rollback'
            },
            {
                title: 'Installer reference',
                path: 'docs/public/reference/deploy-public-reference.md',
                note: 'every command and option'
            },
            {
                title: 'Settings reference',
                path: 'docs/public/reference/env-reference.md',
                note: 'all FM_* settings'
            },
            {
                title: 'Tuning',
                path: 'docs/public/reference/tuning.md',
                note: 'sizing for large fleets'
            }
        ]
    },
    {
        heading: 'Connect an AI agent (MCP)',
        links: [
            {
                title: 'MCP for AI agents',
                path: 'docs/api/guides/23-mcp-for-ai-agents.md',
                note: 'POST /mcp, scoped keys'
            },
            {
                title: 'MCP operations',
                path: 'docs/reference/ai-mcp-operations.md',
                note: 'tools, limits, approvals, audit'
            },
            {
                title: 'MCP client example',
                path: 'mcp.example.json',
                note: 'client config to copy'
            }
        ]
    },
    {
        heading: 'API',
        links: [
            {title: 'Introduction', path: 'docs/api/guides/00-introduction.md'},
            {title: 'Quickstart', path: 'docs/api/guides/01-quickstart.md'},
            {
                title: 'Authentication',
                path: 'docs/api/guides/02-authentication.md'
            },
            {
                title: 'Authorization',
                path: 'docs/api/guides/03-authorization.md'
            },
            {title: 'Errors', path: 'docs/api/guides/06-errors.md'},
            {title: 'Rate limits', path: 'docs/api/guides/08-rate-limits.md'},
            {
                title: 'API catalog',
                path: 'docs/generated/api-catalog.md',
                note: 'every method by area, one line each'
            },
            {
                title: 'OpenAPI spec',
                path: 'docs/generated/api.openapi.json',
                note: 'exact inputs and outputs; large, for tools'
            }
        ]
    },
    {
        heading: 'Concepts and guides',
        links: [
            {
                title: 'Concepts',
                path: 'docs/public/concepts/README.md',
                note: 'names, tags, groups'
            },
            {
                title: 'Device model',
                path: 'docs/public/concepts/device-model.md'
            },
            {
                title: 'Energy and reports',
                path: 'docs/public/architecture/energy-and-reports.md'
            },
            {title: 'Energy API', path: 'docs/api/guides/16-energy.md'},
            {title: 'Alerts', path: 'docs/api/guides/15-alerts.md'},
            {title: 'Schedules', path: 'docs/api/guides/17-schedules.md'},
            {title: 'Webhooks', path: 'docs/api/guides/22-webhooks.md'},
            {title: 'Dashboards', path: 'docs/public/guides/dashboards.md'},
            {title: 'Backups', path: 'docs/reference/backups.md'},
            {title: 'Rollback', path: 'docs/reference/rollback.md'}
        ]
    },
    {
        heading: 'Build on Fleet Manager',
        links: [
            {
                title: 'Plugins',
                path: 'docs/reference/plugins.md',
                note: 'write your own plugin; large'
            },
            {
                title: 'Build your own UI',
                path: 'docs/reference/separate-ui-host-sdk.md',
                note: 'separate or template UI on the Host SDK'
            },
            {
                title: 'Host SDK index',
                path: 'docs/generated/host-sdk-index.md',
                note: 'UI-facing domains and helpers'
            }
        ]
    },
    {
        heading: 'Project',
        links: [
            {
                title: 'Changelog',
                path: 'CHANGELOG.md',
                source: 'deploy/public/CHANGELOG.md'
            },
            {
                title: 'Security policy',
                path: 'SECURITY.md',
                source: 'deploy/public/SECURITY.md'
            },
            {title: 'License', path: 'LICENSE', source: 'deploy/public/LICENSE'}
        ]
    },
    {
        heading: 'Optional',
        links: [
            {
                title: 'API reference',
                path: 'docs/generated/api.md',
                note: 'every method in full; very large'
            },
            {
                title: 'RPC inventory',
                path: 'docs/generated/backend-rpc-inventory.md',
                note: 'owners and permissions per method; large'
            },
            {
                title: 'AI index',
                path: 'docs/generated/ai-index.json',
                note: 'machine-readable map of all docs'
            }
        ]
    }
];

function renderLlmsLink(link: LlmsLink): string {
    const line = `- [${link.title}](${LLMS_PUBLIC_BASE}/${link.path})`;
    return link.note ? `${line}: ${link.note}` : line;
}

export function renderLlms(): string {
    return [
        '# Shelly Fleet Manager',
        '',
        ...LLMS_SUMMARY,
        '',
        ...LLMS_NOTES,
        ...LLMS_SECTIONS.flatMap((section) => [
            '',
            `## ${section.heading}`,
            '',
            ...section.links.map(renderLlmsLink)
        ]),
        ''
    ].join('\n');
}

export function writeAiIndex(): AiIndex {
    const index = generate();
    fs.mkdirSync(GENERATED_DIR, {recursive: true});
    fs.writeFileSync(
        path.join(GENERATED_DIR, 'ai-index.json'),
        `${JSON.stringify(index, null, 2)}\n`
    );
    fs.writeFileSync(
        path.join(GENERATED_DIR, 'ai-index.md'),
        renderMarkdown(index)
    );
    // Two outputs, one source: repo root for GitHub convention, and
    // docs/generated for the Docker image (which only ships that folder).
    fs.writeFileSync(ROOT_LLMS_PATH, renderLlms());
    fs.writeFileSync(path.join(GENERATED_DIR, 'llms.txt'), renderLlms());
    console.log(
        `[ai-index] wrote ${relPath(path.join(GENERATED_DIR, 'ai-index.json'))} + ${relPath(path.join(GENERATED_DIR, 'ai-index.md'))} + ${relPath(ROOT_LLMS_PATH)}`
    );
    return index;
}

if (import.meta.url === `file://${process.argv[1]}`) {
    writeAiIndex();
}
