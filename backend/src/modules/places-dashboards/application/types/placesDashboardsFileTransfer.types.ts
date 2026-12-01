import type {FileTransferOptions} from '@contracts/fileTransfer';
import type {UploadSessionOwner} from './placesDashboardsUploadSessions.types';

export interface FirmwareUploadInput {
    tempPath: string;
    originalName: string;
    sizeBytes: number;
    uploadedBy: string;
    options?: FileTransferOptions;
    owner?: UploadSessionOwner;
    sha256?: string;
    contentType?: string;
}
