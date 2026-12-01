export interface BackupCurrentBinding {
    externalId: string;
    organizationId: string | null;
}

export interface BackupStatusPayload {
    sys?: {backup?: Record<string, unknown>};
    backup?: Record<string, unknown>;
}

export interface RestoreToDeviceParams {
    id: string;
    shellyID: string;
    restore?: Record<string, boolean>;
    // A person confirms an archive that was linked to a device automatically.
    confirmLinkedDevice?: boolean;
}
