import crypto from 'node:crypto';
import fsAsync from 'node:fs/promises';
import path from 'node:path';

import {Injectable} from '@nestjs/common';
import {temporaryFirmwareUploadsPath} from '@platform/config/firmware';
import {tuning} from '@platform/config/tuning';
import {kv} from '@platform/redis/services/redisServices.service';

import {type FirmwareFileDownloads} from '../types/firmware.interfaces';
import {
    artifactIdFromStorageName,
    artifactKey,
    isTemporaryArtifactId,
    isTemporaryFirmwareArtifact,
    sameTemporaryFirmwareOwner,
    TEMP_FIRMWARE_URL_TTL_MS
} from '../utils/firmwareFiles.utils';
import {FirmwareDownloadTokenService} from './firmwareDownloadToken.service';
import {FirmwareFileSystemService} from './firmwareFileSystem.service';

import type {FirmwareUploadOwner} from '../../public/types/firmware.types';
import type {
    FirmwareDownloadRecord,
    TemporaryFirmwareArtifact,
    TemporaryFirmwareFile
} from '../types/firmware.types';

const TEMP_FIRMWARE_CLEANUP_BATCH_SIZE = 200;
const TEMP_FIRMWARE_REGISTRATION_GRACE_MS = 60_000;

type StaleCleanupResult = {inspected: number; removed: number; more: boolean};

/** Temporary firmware files: download tokens, staged uploads, and the cleanup of both once they expire. */
@Injectable()
export class FirmwareTemporaryFilesService implements FirmwareFileDownloads {
    // This process owns file cleanup for these tokens; Redis answers downloads on any process.
    private readonly files = new Map<string, TemporaryFirmwareFile>();
    private cleanupTimer: ReturnType<typeof setInterval> | null = null;
    private staleCleanupDirectory: Awaited<
        ReturnType<typeof fsAsync.opendir>
    > | null = null;
    private staleCleanupRun: Promise<StaleCleanupResult> | null = null;

    public constructor(
        private readonly tokens: FirmwareDownloadTokenService,
        private readonly fileSystem: FirmwareFileSystemService
    ) {}

    public async registerFile(
        filePath: string,
        fileName: string,
        options?: {deleteOnExpire?: boolean}
    ): Promise<string> {
        this.cleanupExpired();
        const token = crypto.randomUUID();
        const expiresAt = Date.now() + TEMP_FIRMWARE_URL_TTL_MS;
        await this.tokens.save(
            token,
            {filePath, fileName, expiresAt},
            TEMP_FIRMWARE_URL_TTL_MS
        );
        this.files.set(token, {
            filePath,
            fileName,
            expiresAt,
            deleteOnExpire: options?.deleteOnExpire ?? true
        });
        return token;
    }

    public async registerArtifact(input: {
        artifactId: string;
        filePath: string;
        storageFileName: string;
        fileName: string;
        contentType: string;
        sizeBytes: number;
        sha256: string;
        owner: FirmwareUploadOwner;
    }): Promise<{artifactId: string; token: string; expiresAt: number}> {
        if (!isTemporaryArtifactId(input.artifactId)) {
            throw new Error('invalid temporary firmware artifact id');
        }
        const expectedPath = path.join(
            temporaryFirmwareUploadsPath,
            path.basename(input.storageFileName)
        );
        if (
            input.filePath !== expectedPath ||
            !input.storageFileName.includes(input.artifactId)
        ) {
            throw new Error('invalid temporary firmware artifact path');
        }
        const expiresAt = Date.now() + TEMP_FIRMWARE_URL_TTL_MS;
        const artifact: TemporaryFirmwareArtifact = {
            artifactId: input.artifactId,
            storageFileName: input.storageFileName,
            fileName: path.basename(input.fileName),
            contentType: input.contentType,
            sizeBytes: input.sizeBytes,
            sha256: input.sha256.toLowerCase(),
            owner: input.owner,
            expiresAt
        };
        await kv.set(
            artifactKey(input.artifactId),
            JSON.stringify(artifact),
            Math.ceil(TEMP_FIRMWARE_URL_TTL_MS / 1000)
        );
        const token = await this.registerFile(
            input.filePath,
            artifact.fileName,
            {deleteOnExpire: true}
        );
        return {artifactId: input.artifactId, token, expiresAt};
    }

    public async resolveArtifact(
        artifactId: string,
        owner: FirmwareUploadOwner
    ): Promise<TemporaryFirmwareArtifact | null> {
        if (!isTemporaryArtifactId(artifactId)) return null;
        const raw = await kv.get(artifactKey(artifactId));
        if (!raw) return null;
        let parsed: unknown;
        try {
            parsed = JSON.parse(raw);
        } catch {
            return null;
        }
        if (
            !isTemporaryFirmwareArtifact(parsed) ||
            parsed.artifactId !== artifactId ||
            !parsed.storageFileName.includes(artifactId) ||
            !sameTemporaryFirmwareOwner(parsed.owner, owner)
        ) {
            return null;
        }
        if (parsed.expiresAt <= Date.now()) {
            await kv.delete(artifactKey(artifactId));
            await this.fileSystem.deleteIfExists(
                path.join(temporaryFirmwareUploadsPath, parsed.storageFileName)
            );
            return null;
        }
        return parsed;
    }

    /** Drops this process's tokens for a deleted file, here and in Redis. */
    public load(token: string): Promise<FirmwareDownloadRecord | null> {
        return this.tokens.load(token);
    }

    public async forgetFile(filePath: string): Promise<void> {
        for (const [token, file] of this.files) {
            if (file.filePath !== filePath) continue;
            await this.tokens.delete(token);
            this.files.delete(token);
        }
    }

    public cleanupExpired(now = Date.now()): void {
        for (const [token, file] of this.files.entries()) {
            if (file.expiresAt > now) continue;
            this.files.delete(token);
            if (file.deleteOnExpire) {
                void this.fileSystem.deleteIfExists(file.filePath);
            }
        }
    }

    // Boot-time cleanup of stale firmware files from previous runs.
    public async cleanupStale(): Promise<StaleCleanupResult> {
        this.staleCleanupRun ??= this.cleanupStaleBatch().finally(() => {
            this.staleCleanupRun = null;
        });
        return this.staleCleanupRun;
    }

    public startCleanup(): void {
        if (this.cleanupTimer) return;
        this.cleanupTimer = setInterval(() => {
            this.cleanupExpired();
            void this.cleanupStale().catch(() => undefined);
        }, tuning.firmware.tempCleanupIntervalMs);
        this.cleanupTimer.unref?.();
    }

    public isCleanupRunning(): boolean {
        return this.cleanupTimer !== null;
    }

    public async stopCleanup(): Promise<void> {
        if (this.cleanupTimer) clearInterval(this.cleanupTimer);
        this.cleanupTimer = null;
        await this.staleCleanupRun?.catch(() => undefined);
        await this.closeStaleCleanupDirectory();
    }

    private async closeStaleCleanupDirectory(): Promise<void> {
        const directory = this.staleCleanupDirectory;
        this.staleCleanupDirectory = null;
        await directory?.close().catch(() => undefined);
    }

    private isActivePath(filePath: string, now: number): boolean {
        for (const file of this.files.values()) {
            if (file.filePath === filePath && file.expiresAt > now) return true;
        }
        return false;
    }

    // Each pass is bounded. Redis failures abort without deleting undecided files.
    private async cleanupStaleBatch(): Promise<StaleCleanupResult> {
        await fsAsync.mkdir(temporaryFirmwareUploadsPath, {recursive: true});
        this.staleCleanupDirectory ??= await fsAsync.opendir(
            temporaryFirmwareUploadsPath
        );
        const directory = this.staleCleanupDirectory;
        let inspected = 0;
        let removed = 0;
        const now = Date.now();
        try {
            while (inspected < TEMP_FIRMWARE_CLEANUP_BATCH_SIZE) {
                const entry = await directory.read();
                if (!entry) {
                    await this.closeStaleCleanupDirectory();
                    return {inspected, removed, more: false};
                }
                inspected++;
                if (!entry.isFile()) continue;
                const filePath = path.join(
                    temporaryFirmwareUploadsPath,
                    entry.name
                );
                if (this.isActivePath(filePath, now)) continue;

                const artifactId = artifactIdFromStorageName(entry.name);
                if (artifactId && (await kv.get(artifactKey(artifactId)))) {
                    continue;
                }

                const stat = await fsAsync.stat(filePath).catch(() => null);
                if (
                    stat &&
                    now - stat.mtimeMs < TEMP_FIRMWARE_REGISTRATION_GRACE_MS
                ) {
                    continue;
                }

                await this.fileSystem.deleteIfExists(filePath);
                removed++;
            }
            return {inspected, removed, more: true};
        } catch (error) {
            await this.closeStaleCleanupDirectory();
            throw error;
        }
    }
}
