/** The certificate namespace, its stored config and its method names, as clients send them. */
export const CERTIFICATE_RPC = {
    namespace: 'certificate',
    config: {enable: true},
    method: {
        Describe: 'Describe',
        List: 'List',
        Get: 'Get',
        Import: 'Import',
        Update: 'Update',
        Delete: 'Delete',
        SetTags: 'SetTags',
        SetGroups: 'SetGroups',
        Export: 'Export',
        GetIssueDefaults: 'GetIssueDefaults',
        IssueDeviceCert: 'IssueDeviceCert',
        SignCsr: 'SignCsr',
        PreflightPush: 'PreflightPush',
        PushToDevices: 'PushToDevices',
        PushStatus: 'PushStatus',
        ListPushes: 'ListPushes'
    }
} as const;

/** The credential namespace, its stored config and its method names, as clients send them. */
export const CREDENTIAL_RPC = {
    namespace: 'credential',
    config: {enable: true},
    method: {
        Describe: 'Describe',
        List: 'List',
        Get: 'Get',
        GetMany: 'GetMany',
        Reveal: 'Reveal',
        Set: 'Set',
        Rotate: 'Rotate',
        Clear: 'Clear',
        Retry: 'Retry',
        ConfirmOld: 'ConfirmOld',
        ListFailed: 'ListFailed',
        PushStatus: 'PushStatus',
        ListPushes: 'ListPushes'
    }
} as const;

/** The deviceIngress namespace and its method names, as clients send them. */
export const DEVICE_INGRESS_RPC = {
    namespace: 'deviceIngress',
    method: {
        Describe: 'Describe',
        ProfileList: 'Profile.List',
        AuthMethods: 'AuthMethods',
        IdentityCreate: 'Identity.Create',
        IdentityGet: 'Identity.Get',
        IdentityUpdate: 'Identity.Update',
        IdentityEnable: 'Identity.Enable',
        IdentityDisable: 'Identity.Disable',
        IdentityList: 'Identity.List',
        CredentialCreateToken: 'Credential.CreateToken',
        EnrollmentTokenCreate: 'EnrollmentToken.Create',
        EnrollmentTokenList: 'EnrollmentToken.List',
        EnrollmentTokenRevoke: 'EnrollmentToken.Revoke',
        CredentialRotate: 'Credential.Rotate',
        CredentialFinalizeRotation: 'Credential.FinalizeRotation',
        CredentialCancelRotation: 'Credential.CancelRotation',
        CredentialRevoke: 'Credential.Revoke',
        CredentialListExpiring: 'Credential.ListExpiring',
        ConnectionList: 'Connection.List',
        ConnectionGet: 'Connection.Get',
        ConnectionDisconnect: 'Connection.Disconnect',
        ConnectionDisconnectSession: 'Connection.DisconnectSession',
        ConnectionReleaseContestedId: 'Connection.ReleaseContestedId',
        RejectionList: 'Rejection.List',
        RejectionResolve: 'Rejection.Resolve',
        SetupPlan: 'Setup.Plan',
        SetupBundle: 'Setup.Bundle',
        SetupReportApply: 'Setup.ReportApply',
        RotationStart: 'Rotation.Start',
        RotationList: 'Rotation.List',
        RotationCancel: 'Rotation.Cancel'
    }
} as const;

/** The discovery namespace and its method names, as clients send them. */
export const DISCOVERY_RPC = {
    namespace: 'discovery',
    method: {
        Describe: 'Describe',
        AdmitDevice: 'AdmitDevice',
        Probe: 'Probe',
        ScanLan: 'ScanLan'
    }
} as const;

/** The waitingroom namespace and its method names, as clients send them. */
export const WAITING_ROOM_RPC = {
    namespace: 'waitingroom',
    method: {
        Describe: 'Describe',
        GetPending: 'GetPending',
        GetDenied: 'GetDenied',
        GetCounts: 'GetCounts',
        List: 'List',
        Get: 'Get',
        Probe: 'Probe',
        ListDenied: 'ListDenied',
        AcceptPendingById: 'AcceptPendingById',
        AcceptPendingByExternalId: 'AcceptPendingByExternalId',
        AcceptBulkStart: 'AcceptBulkStart',
        AcceptAllStart: 'AcceptAllStart',
        AcceptBulkStatus: 'AcceptBulkStatus',
        AcceptBulkCancel: 'AcceptBulkCancel',
        Approve: 'Approve',
        RejectPending: 'RejectPending',
        Reject: 'Reject',
        Quarantine: 'Quarantine'
    }
} as const;
