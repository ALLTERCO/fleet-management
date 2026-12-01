// Sweeps expired audit CSV exports, their download tickets and orphan owner
// rows on an interval; Nest starts it at boot complete.
import fs from 'node:fs';
import fsAsync from 'node:fs/promises';
import path from 'node:path';

import {Inject, Injectable} from '@nestjs/common';
import {AUDIT_EXPORTS_PATH} from '@platform/config/paths';
import {tuning} from '@platform/config/tuning';
import {queryRows} from '@platform/database/PostgresProvider';

import {AUDIT_EXPORT_CLEANUP_LOGGER} from '../types/audit.tokens';

import type {Logger} from '@platform/shared/types/logging/logger.interfaces';
import type {AuditExportSweep} from '../types/audit.interfaces';

// audit-log-<tenant-or-fleet>-<ms>-<nonce>.csv
// Tenant segment matches Zitadel org-id shape (digits) OR the literal
// 'fleet' for provider support instance-wide exports. The 8-char hex nonce
// avoids same-millisecond filename collisions between concurrent
// exporters (two admins in the same tenant clicking Export within the
// same ms would otherwise truncate each other's CSV and the
// ON CONFLICT clause would overwrite the owner row).
// Older single-nonce-free files match the optional group for back-compat.
const AUDIT_EXPORT_FILENAME_RE =
    /^audit-log-([0-9]+|fleet)-(\d+)(?:-[a-f0-9]{8})?\.csv$/;

async function clearAuditDownloadTickets(filename: string): Promise<void> {
    // Cascade deletes the tickets via FK ON DELETE CASCADE.
    await queryRows('DELETE FROM logging.audit_exports WHERE filename = $1', [
        filename
    ]);
}

function getAuditExportCreatedAt(filename: string): number | null {
    // Regex: /^audit-log-([0-9]+|fleet)-(\d+)\.csv$/
    // group 1 = tenant segment, group 2 = epoch ms (the timestamp).
    const match = filename.match(AUDIT_EXPORT_FILENAME_RE);
    if (!match) return null;
    const createdAt = Number(match[2]);
    return Number.isFinite(createdAt) ? createdAt : null;
}

/** The export sweep's interval; the first pass runs at start. */
@Injectable()
export class AuditExportCleanupWorker implements AuditExportSweep {
    private timer: ReturnType<typeof setInterval> | null = null;

    public constructor(
        @Inject(AUDIT_EXPORT_CLEANUP_LOGGER) private readonly logger: Logger
    ) {}

    public start(): void {
        if (this.timer) return;
        if (!fs.existsSync(AUDIT_EXPORTS_PATH)) {
            fs.mkdirSync(AUDIT_EXPORTS_PATH, {recursive: true});
        }
        void this.cleanupExpiredAuditExports();
        this.timer = setInterval(
            () => void this.cleanupExpiredAuditExports(),
            tuning.audit.exportsCleanupIntervalMs
        );
        this.timer.unref?.();
    }

    public stop(): void {
        if (!this.timer) return;
        clearInterval(this.timer);
        this.timer = null;
    }

    public isRunning(): boolean {
        return this.timer !== null;
    }

    // Orchestrator: three independent passes (expired files, stale tickets,
    // orphan rows). Each pass is best-effort and logs its own failures.
    private async cleanupExpiredAuditExports(): Promise<void> {
        const onDiskNames = await this.deleteExpiredAuditExportFiles();
        await this.deleteStaleAuditDownloadTickets();
        await this.reconcileOrphanAuditExportRows(onDiskNames);
    }

    // Walks AUDIT_EXPORTS_PATH, deletes files older than audit.exportTtlMs,
    // and clears their download tickets. Returns the full set of names that
    // were on disk this pass (used by the orphan reconciler).
    private async deleteExpiredAuditExportFiles(): Promise<Set<string>> {
        const now = Date.now();
        const onDiskNames = new Set<string>();
        try {
            const filenames = await fsAsync.readdir(AUDIT_EXPORTS_PATH);
            for (const f of filenames) onDiskNames.add(f);
            await Promise.all(
                filenames
                    .filter((filename) =>
                        AUDIT_EXPORT_FILENAME_RE.test(filename)
                    )
                    .map(async (filename) => {
                        const createdAt =
                            getAuditExportCreatedAt(filename) ??
                            (
                                await fsAsync.stat(
                                    path.join(AUDIT_EXPORTS_PATH, filename)
                                )
                            ).mtimeMs;
                        if (now - createdAt <= tuning.audit.exportTtlMs) {
                            return;
                        }
                        await fsAsync
                            .unlink(path.join(AUDIT_EXPORTS_PATH, filename))
                            .catch((err) =>
                                this.logger.warn(
                                    'audit cleanup: unlink failed for %s',
                                    filename,
                                    {err}
                                )
                            );
                        await clearAuditDownloadTickets(filename);
                    })
            );
        } catch (err) {
            if ((err as NodeJS.ErrnoException | undefined)?.code !== 'ENOENT') {
                this.logger.warn('audit cleanup: readdir failed', {err});
            }
        }
        return onDiskNames;
    }

    // Sweep stale ticket rows so the table doesn't grow unbounded.
    private async deleteStaleAuditDownloadTickets(): Promise<void> {
        try {
            await queryRows(
                'DELETE FROM logging.audit_export_tickets WHERE expires_at <= now()'
            );
        } catch (err) {
            this.logger.warn('audit cleanup: stale ticket sweep failed', {
                err
            });
        }
    }

    // Reconcile orphan owner rows — files manually deleted (volume restore,
    // ops cleanup, ENOENT during unlink) would otherwise leave a permanent
    // row + tickets pointing nowhere.
    private async reconcileOrphanAuditExportRows(
        onDiskNames: ReadonlySet<string>
    ): Promise<void> {
        try {
            const ownerRows = await queryRows<{filename: string}>(
                'SELECT filename FROM logging.audit_exports'
            );
            const orphans = ownerRows
                .map((r) => r.filename)
                .filter((f) => !onDiskNames.has(f));
            if (orphans.length === 0) return;
            await queryRows(
                'DELETE FROM logging.audit_exports WHERE filename = ANY($1::text[])',
                [orphans]
            );
            this.logger.info(
                'audit cleanup: reaped %d orphan owner row(s)',
                orphans.length
            );
        } catch (err) {
            this.logger.warn('audit cleanup: orphan reconcile failed', {err});
        }
    }
}
