import type {
    CoverageDecision,
    CoverageDisposition
} from '../types/aiAssistantOperationCoverageData.types';
import type {ReviewedMount} from '../types/aiAssistantOperationCoverageDataAi.types';

export const method = (
    name: string,
    action = `Call ${name} through fm_read or fm_write.`
): CoverageDecision => ({
    disposition: 'mcp_catalog_method',
    tool: 'fm_read/fm_write',
    method: name,
    rationale: 'The generated RPC catalog is the MCP operation contract.',
    action
});

export const excluded = (
    disposition: CoverageDisposition,
    rationale: string,
    action: string
): CoverageDecision => ({disposition, rationale, action});

/** A route source by file name ('media.ts'; 'web/index.ts' for an index), so a moved file keeps its key. */
export function coverageSourceName(sourceFile: string): string {
    const parts = sourceFile.split('/');
    const name = parts.at(-1) ?? sourceFile;
    return name === 'index.ts' ? parts.slice(-2).join('/') : name;
}

export const REVIEWED_MOUNTS: readonly ReviewedMount[] = [
    {
        path: '/',
        expectedCount: 1,
        ...excluded(
            'static_asset',
            'Fleet SPA static root.',
            'Use the browser UI.'
        )
    },
    {
        path: '/admin',
        expectedCount: 2,
        ...excluded(
            'browser_ui',
            'Admin SPA fallback and static root.',
            'Use the admin browser UI.'
        )
    },
    {
        path: '/admin/assets',
        expectedCount: 1,
        ...excluded(
            'static_asset',
            'Admin browser assets.',
            'Use the admin browser UI.'
        )
    },
    {
        path: '/api',
        expectedCount: 4,
        ...excluded(
            'protocol_adapter',
            'Mounts reviewed child HTTP routers.',
            'See the exact child route coverage rows.'
        )
    },
    {
        path: '/api/organization/deletion',
        expectedCount: 1,
        ...excluded(
            'identity_session',
            'Global human receipt authentication does not bootstrap tenant access.',
            'Use the authenticated organization closure receipt page.'
        )
    },
    {
        path: '/api/auth/session',
        expectedCount: 1,
        ...excluded(
            'identity_session',
            'Browser session router.',
            'Use MCP bearer authentication.'
        )
    },
    {
        path: '/api/device-proxy',
        expectedCount: 1,
        ...excluded(
            'protocol_adapter',
            'Device LAN proxy router.',
            'Use typed device RPCs when available.'
        )
    },
    {
        path: '/api/docs',
        expectedCount: 1,
        ...excluded(
            'mcp_discovery',
            'Browser API documentation router.',
            'Use list_methods and get_api_method.'
        )
    },
    {
        path: '/api/grafana',
        expectedCount: 1,
        ...excluded(
            'external_callback',
            'Grafana alert callback router.',
            'Configure Grafana webhook delivery.'
        )
    },
    {
        path: '/api/notifications',
        expectedCount: 2,
        ...excluded(
            'protocol_adapter',
            'Notification callback and media routers.',
            'See the exact child route coverage rows.'
        )
    },
    {
        path: '/api/oauth',
        expectedCount: 1,
        ...excluded(
            'external_callback',
            'Provider OAuth callback router.',
            'Start with notification.OAuth.Start.'
        )
    },
    {path: '/api/uploads', expectedCount: 1, ...method('fileTransfer.Begin')},
    {
        path: '/api/zitadel/actions',
        expectedCount: 1,
        ...excluded(
            'external_callback',
            'Zitadel Action callback router.',
            'Configure signed Zitadel callbacks.'
        )
    },
    {
        path: '/assets',
        expectedCount: 1,
        ...excluded(
            'static_asset',
            'Frontend build assets.',
            'Use the browser UI.'
        )
    },
    {
        path: '/grafana',
        expectedCount: 1,
        ...excluded(
            'browser_ui',
            'Authenticated Grafana reverse proxy.',
            'Use grafana.GetDashboard for bounded reads; use the browser for the full UI.'
        )
    },
    {
        path: '/images',
        expectedCount: 1,
        ...excluded(
            'static_asset',
            'Frontend image assets.',
            'Use the browser UI.'
        )
    },
    {
        path: '/images/devices',
        expectedCount: 1,
        ...excluded(
            'static_asset',
            'Device model images.',
            'Use device.GetImage for catalogued image data.'
        )
    },
    {
        path: '/llms.txt',
        expectedCount: 1,
        ...excluded(
            'mcp_discovery',
            'Static agent discovery document.',
            'Use list_methods and get_api_method for live discovery.'
        )
    },
    {
        path: '/mcp',
        expectedCount: 1,
        ...excluded(
            'mcp_transport',
            'Streamable HTTP MCP transport.',
            'Use an MCP SDK.'
        )
    },
    {
        path: '/media',
        expectedCount: 2,
        ...excluded(
            'protocol_adapter',
            'Legacy media upload routers.',
            'Use fileTransfer methods and media catalog methods.'
        )
    },
    {
        path: '/node-red',
        expectedCount: 1,
        ...excluded(
            'browser_ui',
            'Authenticated Node-RED editor and protocol proxy.',
            'Use automation.Graph methods for graph authoring.'
        )
    },
    {
        path: '/plugins/:plugin/public',
        expectedCount: 1,
        ...excluded(
            'static_asset',
            'Plugin browser assets only.',
            'Use catalogued plugin RPC methods for operations.'
        )
    },
    {
        path: '/uploads/floor-plans',
        expectedCount: 1,
        ...excluded(
            'static_asset',
            'Authenticated floor-plan browser assets.',
            'Use fileTransfer.ReadChunk for bounded agent reads.'
        )
    }
];
