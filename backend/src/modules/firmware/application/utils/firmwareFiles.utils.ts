import path from 'node:path';

import {DomainError} from '@platform/shared/errors/domainError';

import type {
    FirmwareLibraryItemDto,
    FirmwareUpdateLibraryEntryParamsDto
} from '@contracts/firmware.dto';
import type {FirmwareUploadOwner} from '../../public/types/firmware.types';
import type {TemporaryFirmwareArtifact} from '../types/firmware.types';

export const TEMP_FIRMWARE_URL_TTL_MS = 60 * 60 * 1000;
export const FIRMWARE_LIBRARY_REGISTRY = 'firmware-library';
const TEMP_FIRMWARE_ARTIFACT_PREFIX = 'firmware-temp-artifact:';

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isTemporaryArtifactId(value: string): boolean {
    return UUID_PATTERN.test(value);
}

export function artifactKey(artifactId: string): string {
    return `${TEMP_FIRMWARE_ARTIFACT_PREFIX}${artifactId}`;
}

export function artifactIdFromStorageName(fileName: string): string | null {
    const match = /-([0-9a-f-]{36})(?:\.[a-z0-9]+)$/i.exec(fileName);
    return match && UUID_PATTERN.test(match[1]) ? match[1] : null;
}

export function isTemporaryFirmwareArtifact(
    value: unknown
): value is TemporaryFirmwareArtifact {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return false;
    }
    const record = value as Record<string, unknown>;
    const owner = record.owner as Record<string, unknown> | null;
    return (
        typeof record.artifactId === 'string' &&
        UUID_PATTERN.test(record.artifactId) &&
        typeof record.storageFileName === 'string' &&
        path.basename(record.storageFileName) === record.storageFileName &&
        typeof record.fileName === 'string' &&
        path.basename(record.fileName) === record.fileName &&
        typeof record.contentType === 'string' &&
        typeof record.sizeBytes === 'number' &&
        typeof record.sha256 === 'string' &&
        /^[a-f0-9]{64}$/i.test(record.sha256) &&
        owner !== null &&
        typeof owner === 'object' &&
        (owner.organizationId === undefined ||
            typeof owner.organizationId === 'string') &&
        typeof owner.userId === 'string' &&
        (owner.username === undefined || typeof owner.username === 'string') &&
        (owner.credentialId === undefined ||
            typeof owner.credentialId === 'string') &&
        typeof record.expiresAt === 'number'
    );
}

export function sameTemporaryFirmwareOwner(
    stored: FirmwareUploadOwner,
    caller: FirmwareUploadOwner
): boolean {
    return (
        stored.organizationId === caller.organizationId &&
        stored.userId === caller.userId &&
        stored.username === caller.username &&
        stored.credentialId === caller.credentialId
    );
}

export function sanitizeOptionalText(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed.slice(0, 120) : undefined;
}

export function parseTags(value: unknown): string[] {
    if (typeof value !== 'string') return [];
    return value
        .split(',')
        .map((tag) => tag.trim())
        .filter(Boolean)
        .slice(0, 20);
}

/** The entry with the edited fields applied; an omitted field keeps its value. */
export function applyLibraryEntryUpdate(
    item: FirmwareLibraryItemDto,
    params: FirmwareUpdateLibraryEntryParamsDto
): FirmwareLibraryItemDto {
    return {
        ...item,
        name: sanitizeOptionalText(params.name) || item.name,
        app:
            params.app !== undefined
                ? sanitizeOptionalText(params.app)
                : item.app,
        model:
            params.model !== undefined
                ? sanitizeOptionalText(params.model)
                : item.model,
        ver:
            params.ver !== undefined
                ? sanitizeOptionalText(params.ver)
                : item.ver,
        fwId:
            params.fwId !== undefined
                ? sanitizeOptionalText(params.fwId)
                : item.fwId,
        channel:
            params.channel === 'stable' ||
            params.channel === 'beta' ||
            params.channel === 'custom'
                ? params.channel
                : params.channel === ''
                  ? undefined
                  : item.channel,
        tags: params.tags !== undefined ? parseTags(params.tags) : item.tags
    };
}

export function firmwareExtension(originalName: string): string {
    const ext = path.extname(path.basename(originalName)).toLowerCase();
    if (!['.zip', '.bin', '.ota', '.sfu', '.swu'].includes(ext)) {
        throw DomainError.invalidParams('unsupported firmware file type');
    }
    return ext;
}

export function getFirmwareLibraryFilePath(
    libraryFolder: string,
    item: FirmwareLibraryItemDto
): string {
    return path.join(libraryFolder, path.basename(item.storedFileName || ''));
}
