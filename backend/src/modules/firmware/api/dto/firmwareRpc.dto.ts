/** The RPC namespace and method names of the firmware module, as clients send them. */
export const FIRMWARE_RPC = {
    namespace: 'firmware',
    method: {
        Describe: 'Describe',
        RegisterManualUpdate: 'RegisterManualUpdate',
        UnregisterManualUpdate: 'UnregisterManualUpdate',
        StartUpdateJob: 'StartUpdateJob',
        CheckForUpdateBulk: 'CheckForUpdateBulk',
        GetAutoUpdateDevices: 'GetAutoUpdateDevices',
        GetAutoUpdateModes: 'GetAutoUpdateModes',
        SetAutoUpdate: 'SetAutoUpdate',
        SetAutoUpdateBulk: 'SetAutoUpdateBulk',
        GetAutoUpdateStatus: 'GetAutoUpdateStatus',
        GetAutoUpdateMode: 'GetAutoUpdateMode',
        SetAutoUpdateMode: 'SetAutoUpdateMode',
        SetAutoUpdateModeBulk: 'SetAutoUpdateModeBulk',
        GetAutoUpdateChannel: 'GetAutoUpdateChannel',
        SetAutoUpdateChannel: 'SetAutoUpdateChannel',
        GetLastAutoUpdateRun: 'GetLastAutoUpdateRun',
        TriggerAutoUpdate: 'TriggerAutoUpdate',
        ListLibrary: 'ListLibrary',
        CreateUploadTicket: 'CreateUploadTicket',
        CreateLibraryDownloadUrl: 'CreateLibraryDownloadUrl',
        UpdateLibraryEntry: 'UpdateLibraryEntry',
        DeleteLibraryEntry: 'DeleteLibraryEntry'
    }
} as const;

/** The OTA namespace and method names, as clients send them. */
export const OTA_RPC = {
    namespace: 'ota',
    method: {
        Describe: 'Describe',
        Update: 'Update',
        Start: 'Start',
        Write: 'Write',
        Data: 'Data',
        Commit: 'Commit',
        Abort: 'Abort',
        Revert: 'Revert'
    }
} as const;
