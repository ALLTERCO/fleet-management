import {type FileUploadKind} from '@contracts/fileTransfer';

export const DEFAULT_READ_CHUNK_BYTES = 64 * 1024;

export const MEDIA_MAX_BYTES = 10 * 1024 * 1024;

export const FIRMWARE_MAX_BYTES = 64 * 1024 * 1024;

export const BASE64_PATTERN =
    /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export function ticketKind(kind: FileUploadKind) {
    return kind === 'visual_asset' ? 'visual_asset' : kind;
}

export function writeLockKey(uploadId: string): string {
    return `file-transfer:write:${uploadId}`;
}

export function finalizeClaimKey(uploadId: string): string {
    return `file-transfer:finalize:${uploadId}`;
}

export function contentTypeForFile(fileName: string): string {
    if (fileName.endsWith('.csv') || fileName.endsWith('.csv.gz')) {
        return fileName.endsWith('.gz') ? 'application/gzip' : 'text/csv';
    }
    if (fileName.endsWith('.html')) return 'text/html';
    if (fileName.endsWith('.xlsx')) {
        return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    }
    if (fileName.endsWith('.pdf')) return 'application/pdf';
    if (fileName.endsWith('.zip')) return 'application/zip';
    if (fileName.endsWith('.png')) return 'image/png';
    if (fileName.endsWith('.jpg') || fileName.endsWith('.jpeg')) {
        return 'image/jpeg';
    }
    if (fileName.endsWith('.webp')) return 'image/webp';
    if (fileName.endsWith('.svg')) return 'image/svg+xml';
    if (fileName.endsWith('.gif')) return 'image/gif';
    return 'application/octet-stream';
}
