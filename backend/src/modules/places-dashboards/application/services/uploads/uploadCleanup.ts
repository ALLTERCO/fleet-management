import fs from 'node:fs/promises';
import path from 'node:path';

import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {multerTempPath} from '@platform/web/utils/webUploadPaths.util';

import {UPLOAD_STAGING_CLEANUP_BATCH_SIZE} from '../../utils/placesDashboardsUploadCleanup.util';
import {UploadSessions} from './uploadSessions';

const UPLOAD_STAGING_LEGACY_GRACE_MS = 60_000;
export const uploadStagingRoot = path.resolve(
    __dirname,
    '../../../../../../uploads/temp/file-transfer'
);

const MULTER_TEMP_NAME = /^[0-9a-f]{32}$/;
const MULTER_TEMP_SWEEP_MAX_ENTRIES = 5000;

interface UploadStagingCleanupResult {
    inspected: number;
    removed: number;
    cursor: string | null;
    more: boolean;
}

export function uploadStagingPath(uploadId: string): string {
    return path.join(uploadStagingRoot, uploadId);
}

// Multer leaves its file behind when the process dies mid-request; only old top-level 32-hex files go.
export async function sweepMulterTempFiles(
    now = Date.now(),
    root = multerTempPath
): Promise<number> {
    const directory = await fs
        .opendir(root)
        .catch((error: NodeJS.ErrnoException) => {
            if (error.code === 'ENOENT') return null;
            throw error;
        });
    if (!directory) return 0;
    let inspected = 0;
    let removed = 0;
    try {
        for await (const entry of directory) {
            if (++inspected > MULTER_TEMP_SWEEP_MAX_ENTRIES) break;
            if (!entry.isFile() || !MULTER_TEMP_NAME.test(entry.name)) continue;
            const filePath = path.join(root, entry.name);
            const stat = await fs.stat(filePath).catch(() => null);
            if (!stat || now - stat.mtimeMs <= tuning.upload.tempMaxAgeMs) {
                continue;
            }
            await fs.unlink(filePath).then(
                () => {
                    removed++;
                },
                (error: NodeJS.ErrnoException) => {
                    if (error.code !== 'ENOENT') throw error;
                }
            );
        }
    } finally {
        await directory.close().catch(() => undefined);
    }
    return removed;
}

/** Delay between full staging sweeps. */
export function uploadStagingCleanupIntervalMs(): number {
    return Math.max(
        1000,
        Math.min(
            tuning.firmware.tempCleanupIntervalMs,
            Math.floor(tuning.upload.sessionTtlMs / 3)
        )
    );
}

/** What UploadCleanup offers its takers. */
interface UploadCleanupContract
    extends Pick<
        UploadCleanup,
        'runUploadStagingCleanupBatch' | 'settleUploadStagingCleanup'
    > {}

@Injectable()
export class UploadCleanup implements UploadCleanupContract {
    private scanDirectory: Awaited<ReturnType<typeof fs.opendir>> | null = null;

    private cleanupRun: Promise<UploadStagingCleanupResult> | null = null;

    private async closeScanDirectory(): Promise<void> {
        const directory = this.scanDirectory;
        this.scanDirectory = null;
        await directory?.close().catch(() => undefined);
    }

    private async unlinkStagingFile(name: string): Promise<void> {
        await fs
            .unlink(uploadStagingPath(name))
            .catch((error: NodeJS.ErrnoException) => {
                if (error.code !== 'ENOENT') throw error;
            });
    }

    private async cleanupBatch(): Promise<UploadStagingCleanupResult> {
        await fs.mkdir(uploadStagingRoot, {recursive: true});
        this.scanDirectory ??= await fs.opendir(uploadStagingRoot);
        let inspected = 0;
        let removed = 0;
        let cursor: string | null = null;

        try {
            while (inspected < UPLOAD_STAGING_CLEANUP_BATCH_SIZE) {
                const entry = await this.scanDirectory.read();
                if (!entry) {
                    await this.closeScanDirectory();
                    return {inspected, removed, cursor, more: false};
                }
                inspected++;
                cursor = entry.name;
                if (!entry.isFile() || !/^[0-9a-f-]{36}$/i.test(entry.name)) {
                    continue;
                }

                // A store error leaves the file untouched and restarts the sweep.
                const expiresAt =
                    await UploadSessions.uploadSessionExpiryForCleanup(
                        entry.name
                    );
                if (expiresAt !== null && expiresAt > Date.now()) continue;
                if (expiresAt === null) {
                    const stat = await fs
                        .stat(uploadStagingPath(entry.name))
                        .catch(() => null);
                    if (
                        stat &&
                        Date.now() - stat.mtimeMs <=
                            tuning.upload.sessionTtlMs +
                                UPLOAD_STAGING_LEGACY_GRACE_MS
                    ) {
                        continue;
                    }
                }
                await this.unlinkStagingFile(entry.name);
                removed++;
            }
            return {inspected, removed, cursor, more: true};
        } catch (error) {
            await this.closeScanDirectory();
            throw error;
        }
    }

    async runUploadStagingCleanupBatch(): Promise<UploadStagingCleanupResult> {
        this.cleanupRun ??= this.cleanupBatch().finally(() => {
            this.cleanupRun = null;
        });
        return this.cleanupRun;
    }

    /** Waits for the running batch (its failure ignored), then closes the scan directory. */
    async settleUploadStagingCleanup(): Promise<void> {
        await this.cleanupRun?.catch(() => undefined);
        await this.closeScanDirectory();
    }
}
