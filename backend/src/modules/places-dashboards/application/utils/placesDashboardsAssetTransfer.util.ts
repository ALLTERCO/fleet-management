import {DomainError} from '@platform/shared/errors/domainError';

export const ASSET_TRANSFER_DEFAULT_CHUNK_BYTES = 64 * 1024;

export const ASSET_TRANSFER_MAX_CHUNK_BYTES = 128 * 1024;

export const ASSET_TRANSFER_MAX_UPLOAD_BYTES = 1024 * 1024;

const RESPONSE_METADATA_RESERVE_BYTES = 4096;

export const MIN_UPLOAD_BYTES = 1;

const BASE64_PATTERN =
    /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export function invalidParams(message: string): never {
    throw DomainError.invalidParams(message);
}

export function assertIntegerInRange(
    value: number,
    name: string,
    minimum: number,
    maximum: number
): void {
    if (!Number.isInteger(value) || value < minimum || value > maximum) {
        invalidParams(
            `${name} must be an integer from ${minimum} to ${maximum}`
        );
    }
}

export function decodeCanonicalAssetBase64(
    data: string,
    maxBytes: number
): Buffer {
    const maxEncodedLength = 4 * Math.ceil(maxBytes / 3);
    if (
        data.length === 0 ||
        data.length > maxEncodedLength ||
        data.length % 4 !== 0 ||
        !BASE64_PATTERN.test(data)
    ) {
        return invalidParams('data must be canonical padded base64');
    }
    const bytes = Buffer.from(data, 'base64');
    if (bytes.toString('base64') !== data) {
        return invalidParams('data must be canonical padded base64');
    }
    if (bytes.byteLength < MIN_UPLOAD_BYTES || bytes.byteLength > maxBytes) {
        return invalidParams(
            `decoded asset must be from ${MIN_UPLOAD_BYTES} to ${maxBytes} bytes`
        );
    }
    return bytes;
}

export function responseSafeChunkBytes(maxResponseBytes: number): number {
    const base64Budget = Math.max(
        4,
        maxResponseBytes - RESPONSE_METADATA_RESERVE_BYTES
    );
    return Math.max(
        1,
        Math.min(
            ASSET_TRANSFER_MAX_CHUNK_BYTES,
            Math.floor(base64Budget / 4) * 3
        )
    );
}

export function assetUnavailable(): never {
    throw new DomainError('OperationFailed', {
        message: 'asset file is unavailable',
        operation: 'asset.ReadChunk'
    });
}
