import type {McpContext} from './aiAssistantFleetDocsMcp.types';

export interface AiIndex {
    mcpResources: {
        uri: string;
        source: string;
        role: string;
        safeMode: string;
    }[];
    mcpSearchResources: {id: string; source: string; role: string}[];
    resources: {id: string; path: string}[];
}

// All mandatory except elicit: not every client can prompt; others use the confirm token
export type FmToolContext = Required<
    Pick<McpContext, 'execute' | 'caller' | 'audit' | 'level' | 'role'>
> &
    Pick<McpContext, 'elicit' | 'operations' | 'signal'>;

/** Operator-worded fleet tasks for the client's prompt menu; a test pins each named tool */
export interface McpPrompt {
    name: string;
    title: string;
    description: string;
    arguments?: {name: string; description: string; required?: boolean}[];
    build: (args: Record<string, string>) => string;
}
