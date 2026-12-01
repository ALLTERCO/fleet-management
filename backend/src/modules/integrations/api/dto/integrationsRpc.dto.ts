/** The mobile namespace, its stored config and its method names, as clients send them. */
export const MOBILE_RPC = {
    namespace: 'mobile',
    viewerVisible: true,
    config: {enable: true},
    method: {
        Describe: 'Describe',
        GetBootstrap: 'GetBootstrap',
        SyncDelta: 'SyncDelta'
    }
} as const;

/** The plugin namespace, its alias names and its method names, as clients send them. */
export const PLUGIN_RPC = {
    namespace: 'plugin',
    method: {
        Describe: 'Describe',
        List: 'List',
        Upload: 'Upload',
        Remove: 'Remove'
    },
    alias: {
        List: 'pluginmgr.list',
        Upload: 'pluginmgr.upload',
        Remove: 'pluginmgr.remove'
    }
} as const;

/** The irlibrary namespace and its method names, as clients send them. */
export const IRLIBRARY_RPC = {
    namespace: 'irlibrary',
    viewerVisible: true,
    method: {
        Describe: 'Describe',
        List: 'List',
        Save: 'Save',
        Update: 'Update',
        Delete: 'Delete',
        ImportFile: 'ImportFile',
        CatalogList: 'CatalogList',
        ImportCatalog: 'ImportCatalog',
        PushToDevice: 'PushToDevice'
    }
} as const;
