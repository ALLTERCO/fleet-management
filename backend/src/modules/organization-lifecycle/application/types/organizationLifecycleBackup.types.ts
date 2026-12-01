export interface ArchiveSeal {
    sha256: string;
    size: number;
    // Absent when no key was configured at write time.
    mac?: string;
    keyId?: string;
}

export interface ParsedBackupArchive {
    model: string;
    app: string;
    fwVersion: string;
    sourceDeviceId: string;
    deviceName: string;
    contents: Record<string, boolean>;
}

export interface BackupUnitResult {
    backupId?: string;
    result?: unknown;
}

export interface BackupMetadata {
    id: string;
    // Capturing org, never reassigned (not on device transfer) so reads cannot leak; null = unstamped, backfilled.
    organizationId: string | null;
    device: {
        id: number | null;
        external_id: string;
    };
    name: string;
    /** @deprecated Use device.external_id for the capture snapshot. */
    shellyID: string;
    deviceName: string;
    model: string;
    app: string;
    fwVersion: string;
    createdAt: number;
    createdDateKey: string;
    fileSize: number;
    contents: Record<string, boolean>;
    contentsSummary: string;
    groupIds: number[];
    groupNames: string[];
    // Provenance: 'imported' for an uploaded archive, 'device' or absent for a live capture.
    source?: 'device' | 'imported';
    // Registry record only; normalizeStoredBackup drops these, so they never reach the API.
    integrity?: ArchiveSeal;
    importedBy?: {userId?: string; username?: string};
    importedAt?: number;
    metadata: Record<string, unknown>;
}
