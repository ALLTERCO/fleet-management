/** The branding namespace and its method names, as clients send them. */
export const BRANDING_RPC = {
    namespace: 'branding',
    method: {
        Describe: 'Describe',
        GetPolicy: 'GetPolicy',
        GetPreview: 'GetPreview',
        GetDefault: 'GetDefault',
        SetPolicy: 'SetPolicy',
        Activate: 'Activate',
        Reset: 'Reset',
        SetLogo: 'SetLogo',
        DeleteLogo: 'DeleteLogo',
        SetIcon: 'SetIcon',
        DeleteIcon: 'DeleteIcon',
        SetFont: 'SetFont',
        DeleteFont: 'DeleteFont',
        GetMailTemplate: 'GetMailTemplate',
        SetMailTemplate: 'SetMailTemplate',
        ResetMailTemplate: 'ResetMailTemplate'
    }
} as const;

/** The job namespace and its method names, as clients send them. */
export const JOB_RPC = {
    namespace: 'job',
    method: {
        Describe: 'Describe',
        ListActive: 'ListActive',
        Get: 'Get',
        Capabilities: 'Capabilities',
        Cancel: 'Cancel',
        Resume: 'Resume'
    }
} as const;

/** The organization namespace and its method names, as clients send them. */
export const ORGANIZATION_RPC = {
    namespace: 'organization',
    method: {
        Describe: 'Describe',
        RequestExport: 'RequestExport',
        GetExport: 'GetExport',
        GetDeletionEligibility: 'GetDeletionEligibility',
        AssignDeletionOwner: 'AssignDeletionOwner',
        TransferDeletionOwner: 'TransferDeletionOwner',
        RequestDeletion: 'RequestDeletion',
        ListDeletionRequests: 'ListDeletionRequests',
        CancelDeletionRequest: 'CancelDeletionRequest',
        GetProfile: 'GetProfile',
        SetProfile: 'SetProfile',
        GetDefaults: 'GetDefaults',
        GetScopeModel: 'GetScopeModel'
    }
} as const;
