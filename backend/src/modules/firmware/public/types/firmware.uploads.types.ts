import type {FileTransferOptions} from '@contracts/fileTransfer';

export interface FirmwareUploadUser {
    organizationId?: string;
    userId?: string;
    username?: string;
}

/** The owner recorded on a staged upload. */
export interface FirmwareUploadOwner extends FirmwareUploadUser {
    credentialId?: string;
}

export interface FirmwareUploadInput {
    tempPath: string;
    originalName: string;
    sizeBytes: number;
    uploadedBy: string;
    options?: FileTransferOptions;
    owner?: FirmwareUploadOwner;
    sha256?: string;
    contentType?: string;
}

export interface FirmwareStoredFile {
    filePath: string;
    fileName: string;
    contentType: string;
    sizeBytes: number;
    sha256?: string;
}

export interface FirmwareDownloadRecord {
    filePath: string;
    fileName: string;
    expiresAt: number;
}

/** What file transfer expects from the owner of the 'firmware' upload kind. */
export interface FirmwareUploadHandler {
    /** Throws when the file name is not a firmware image. */
    checkFileName(fileName: string): void;
    /** Stores an uploaded image and returns file transfer's result. */
    processUpload(input: FirmwareUploadInput): Promise<Record<string, unknown>>;
    /** The download kinds firmware serves; each answers undefined when not found. */
    readonly downloads: Readonly<
        Record<
            'firmware_library' | 'firmware_temporary',
            (
                artifactId: string,
                owner: FirmwareUploadOwner
            ) => Promise<FirmwareStoredFile | undefined>
        >
    >;
}

/** The HTTP firmware-file route's view of the download tokens. */
export interface FirmwareFileDownloads {
    /** Removes expired temporary files and their tokens. */
    cleanupExpired(): void;
    /** The file a token grants; null when unknown or expired. */
    load(token: string): Promise<FirmwareDownloadRecord | null>;
}
