/** The mcp_approval namespace, its stored config and its method names, as clients send them. */
export const MCP_APPROVAL_RPC = {
    namespace: 'mcp_approval',
    config: {enable: true},
    method: {
        Describe: 'Describe',
        List: 'List',
        Revoke: 'Revoke',
        GetRoutineMode: 'GetRoutineMode',
        SetRoutineMode: 'SetRoutineMode'
    }
} as const;
