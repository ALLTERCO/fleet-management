import type {
    FirmwareFileDownloads,
    FirmwareUploadHandler
} from './firmware.uploads.types';

export type {
    FirmwareDevice,
    FirmwareDeviceReply,
    FirmwareOffer
} from './firmware.devices.types';
export type {
    FirmwareJobAuthority,
    FirmwareJobUnitUpdate,
    FirmwareQueuedUnit
} from './firmware.jobs.types';
export type {
    FirmwareDownloadRecord,
    FirmwareFileDownloads,
    FirmwareStoredFile,
    FirmwareUploadHandler,
    FirmwareUploadInput,
    FirmwareUploadOwner,
    FirmwareUploadUser
} from './firmware.uploads.types';

/** The alert event firmware raises when an update or check fails. */
export interface FirmwareAlertEvent {
    kind: 'firmware_operation_failed';
    organizationId: string;
    shellyID: string;
    errorMessage: string;
}

/** One closed tenant's temporary firmware, as organization deletion lists it. */
export interface FirmwareOrganizationPurge {
    organizationId: string;
    artifacts: readonly {artifactId: string; storageFileName: string}[];
    signal: AbortSignal;
    /** Throws when the deletion lost its fence, so the purge stops. */
    assertFence(): Promise<void>;
}

/** What app and the other modules call on firmware (FirmwareFacade). */
export interface FirmwareApi {
    uploadHandler(): FirmwareUploadHandler;
    fileDownloads(): FirmwareFileDownloads;
    purgeOrganizationTemporaryFirmware(
        input: FirmwareOrganizationPurge
    ): Promise<{filePaths: string[]}>;
}
