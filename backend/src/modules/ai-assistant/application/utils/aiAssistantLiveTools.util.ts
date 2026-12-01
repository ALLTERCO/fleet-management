import type {LiveTool} from '../types/aiAssistantLiveToolsAi.types';

export const LIVE_TOOLS: LiveTool[] = [
    {
        name: 'list_devices',
        title: 'List devices',
        description:
            'List fleet devices (slim, capability-filtered for the caller). Read-only; runs device.List as the authenticated user.',
        rpcMethod: 'device.List'
    },
    {
        name: 'read_energy',
        title: 'Read energy history',
        description:
            'Query aggregated energy history. Read-only; runs energy.Query as the authenticated user. Requires from, to and tags; see get_api_method("energy.Query") for the tag vocabulary.',
        rpcMethod: 'energy.Query'
    }
];

export function isLiveTool(name: string): boolean {
    return LIVE_TOOLS.some((entry) => entry.name === name);
}
