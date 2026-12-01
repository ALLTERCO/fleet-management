/** The variables namespace and its method names, as clients send them. */
export const VARIABLES_RPC = {
    namespace: 'variables',
    viewerVisible: true,
    method: {
        Describe: 'Describe',
        List: 'List',
        Get: 'Get',
        Set: 'Set',
        Delete: 'Delete'
    }
} as const;

/** The schedule namespace and its method names, as clients send them. */
export const SCHEDULE_RPC = {
    namespace: 'schedule',
    method: {
        Describe: 'Describe',
        List: 'List',
        Create: 'Create',
        Update: 'Update',
        Delete: 'Delete',
        DeleteAll: 'DeleteAll'
    }
} as const;

/** The scopedautomation namespace and its method names, as clients send them. */
export const SCOPED_AUTOMATION_RPC = {
    namespace: 'scopedautomation',
    method: {
        Describe: 'Describe',
        Create: 'Create',
        List: 'List',
        Get: 'Get',
        Update: 'Update',
        Delete: 'Delete',
        Run: 'Run'
    }
} as const;
