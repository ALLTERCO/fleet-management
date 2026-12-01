import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import {Injectable} from '@nestjs/common';
import {
    firmwareLibraryPath,
    temporaryFirmwareUploadsPath
} from '@platform/config/firmware';
import {Registry} from '@platform/rpc/services/Registry';
import {computeSha256} from '@platform/shared/services/fileSha256';

import {type FirmwareUploadHandler} from '../types/firmware.interfaces';
import {
    FIRMWARE_LIBRARY_REGISTRY,
    firmwareExtension,
    getFirmwareLibraryFilePath,
    parseTags,
    sanitizeOptionalText
} from '../utils/firmwareFiles.utils';
import {FirmwareFileSystemService} from './firmwareFileSystem.service';
import {FirmwareLibraryService} from './firmwareLibrary.service';
import {FirmwareTemporaryFilesService} from './firmwareTemporaryFiles.service';

import type {FirmwareLibraryItemDto} from '@contracts/firmware.dto';
import type {FirmwareUploadOwner} from '../../public/types/firmware.types';
import type {
    FirmwareStoredFile,
    FirmwareUploadInput
} from '../types/firmware.types';

/** Firmware's part of file transfer, as a handler file transfer is given. */
@Injectable()
export class FirmwareUploadService implements FirmwareUploadHandler {
    public readonly downloads = {
        firmware_library: (
            artifactId: string
        ): Promise<FirmwareStoredFile | undefined> =>
            this.resolveLibraryDownload(artifactId),
        firmware_temporary: (
            artifactId: string,
            owner: FirmwareUploadOwner
        ): Promise<FirmwareStoredFile | undefined> =>
            this.resolveTemporaryDownload(artifactId, owner)
    };

    public constructor(
        private readonly library: FirmwareLibraryService,
        private readonly files: FirmwareFileSystemService,
        private readonly temporaryFiles: FirmwareTemporaryFilesService,
        private readonly registry: Registry
    ) {}

    public checkFileName(fileName: string): void {
        firmwareExtension(fileName);
    }

    public async processUpload(
        input: FirmwareUploadInput
    ): Promise<Record<string, unknown>> {
        const ext = firmwareExtension(input.originalName);
        const safeBase = path
            .basename(input.originalName, ext)
            .replace(/[^a-zA-Z0-9._-]+/g, '_')
            .slice(0, 80);
        const retention =
            input.options?.retention === 'library' ? 'library' : 'temporary';
        const artifactId = crypto.randomUUID();
        const fileName = `${safeBase || 'firmware'}-${artifactId}${ext}`;
        const destPath = path.join(
            retention === 'library'
                ? firmwareLibraryPath
                : temporaryFirmwareUploadsPath,
            fileName
        );
        await this.files.moveUploaded(input.tempPath, destPath);
        try {
            if (retention === 'temporary') {
                return await this.storeTemporary(
                    input,
                    destPath,
                    fileName,
                    artifactId
                );
            }
            return await this.storeInLibrary(input, destPath, fileName, ext);
        } catch (error) {
            await fs.unlink(destPath).catch(() => undefined);
            throw error;
        }
    }

    private async storeTemporary(
        input: FirmwareUploadInput,
        destPath: string,
        fileName: string,
        artifactId: string
    ): Promise<Record<string, unknown>> {
        const retention = 'temporary';
        if (input.owner && input.sha256) {
            const registered = await this.temporaryFiles.registerArtifact({
                artifactId,
                filePath: destPath,
                storageFileName: fileName,
                fileName: input.originalName,
                contentType: input.contentType || 'application/octet-stream',
                sizeBytes: input.sizeBytes,
                sha256: input.sha256,
                owner: input.owner
            });
            return {
                artifactId: registered.artifactId,
                expiresAt: new Date(registered.expiresAt).toISOString(),
                fileName,
                retention,
                url: `/media/firmware-file/${registered.token}`
            };
        }
        const token = await this.temporaryFiles.registerFile(
            destPath,
            input.originalName,
            {deleteOnExpire: true}
        );
        return {
            fileName,
            retention,
            url: `/media/firmware-file/${token}`
        };
    }

    private async storeInLibrary(
        input: FirmwareUploadInput,
        destPath: string,
        fileName: string,
        ext: string
    ): Promise<Record<string, unknown>> {
        const id = crypto.randomUUID();
        const checksum = await computeSha256(destPath);
        const item: FirmwareLibraryItemDto = {
            id,
            name:
                sanitizeOptionalText(input.options?.name) ||
                path.basename(input.originalName, ext),
            originalFileName: input.originalName,
            storedFileName: fileName,
            uploadedAt: Date.now(),
            uploadedBy: input.uploadedBy,
            fileSize: input.sizeBytes,
            checksum,
            app: sanitizeOptionalText(input.options?.app),
            model: sanitizeOptionalText(input.options?.model),
            ver: sanitizeOptionalText(input.options?.ver),
            fwId: sanitizeOptionalText(input.options?.fwId),
            channel: input.options?.channel,
            tags: parseTags(input.options?.tags)
        };
        await this.registry.addToRegistry(FIRMWARE_LIBRARY_REGISTRY, id, item);
        this.library.invalidateCache();
        return {fileName, retention: 'library', item};
    }

    public async resolveLibraryDownload(
        artifactId: string
    ): Promise<FirmwareStoredFile | undefined> {
        const item = await this.library.item(artifactId);
        if (!item) return undefined;
        return {
            filePath: getFirmwareLibraryFilePath(firmwareLibraryPath, item),
            fileName: item.originalFileName,
            contentType: 'application/octet-stream',
            sizeBytes: item.fileSize,
            sha256: item.checksum
        };
    }

    public async resolveTemporaryDownload(
        artifactId: string,
        owner: FirmwareUploadOwner
    ): Promise<FirmwareStoredFile | undefined> {
        const artifact = await this.temporaryFiles.resolveArtifact(
            artifactId,
            owner
        );
        if (!artifact) return undefined;
        // Redis metadata crosses workers, so the temp directory must be mounted at the same path for the bytes to cross too.
        const filePath = path.join(
            temporaryFirmwareUploadsPath,
            artifact.storageFileName
        );
        const stat = await fs.stat(filePath).catch(() => null);
        if (!stat?.isFile()) return undefined;
        return {
            filePath,
            fileName: artifact.fileName,
            contentType: artifact.contentType,
            sizeBytes: artifact.sizeBytes,
            sha256: artifact.sha256
        };
    }
}
