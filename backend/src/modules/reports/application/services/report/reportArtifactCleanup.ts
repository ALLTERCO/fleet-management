import fs from 'node:fs/promises';
import path from 'node:path';

import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../../platform/config/tuning';
import * as PostgresProvider from '../../../../../platform/database/PostgresProvider';
import {UPLOADS_DIR} from '../../../../../platform/shared/csvExport';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {reportArtifactTtlMs} from './reportRetention';

const REPORT_ARTIFACT_RE = /\.(csv(?:\.gz)?|html|xlsx|pdf(?:\.tmp)?)$/;

/** Sweeps that delete expired report artifacts and report instance rows. */
export interface ReportArtifactSweeps {
    cleanupExpiredReportArtifacts(nowMs?: number): Promise<number>;
    cleanupExpiredReportInstances(): Promise<number>;
}

/** Deletes expired report files in the uploads folder and expired report instance rows. */
@Injectable()
export class ReportArtifactCleaner implements ReportArtifactSweeps {
    private readonly logger = getLogger('reportArtifactCleanup');

    public async cleanupExpiredReportArtifacts(
        nowMs = Date.now()
    ): Promise<number> {
        let deleted = 0;
        try {
            const filenames = await fs.readdir(UPLOADS_DIR);
            for (const filename of filenames) {
                if (!REPORT_ARTIFACT_RE.test(filename)) continue;
                if (await this.deleteIfExpired(filename, nowMs)) deleted += 1;
            }
        } catch (error) {
            if ((error as {code?: string})?.code !== 'ENOENT') {
                this.logger.warn('report cleanup: readdir failed', {
                    err: error
                });
            }
        }
        await this.cleanupExpiredReportInstances();
        return deleted;
    }

    public async cleanupExpiredReportInstances(): Promise<number> {
        try {
            const rows = await PostgresProvider.queryRows<{id: number}>(
                `DELETE FROM logging.report_instances
              WHERE "timestamp" <= now() - ($1::int * interval '1 day')
              RETURNING id`,
                [tuning.report.artifactTtlDays]
            );
            return rows.length;
        } catch (error) {
            this.logger.warn('report cleanup: instance sweep failed', {
                err: error
            });
            return 0;
        }
    }

    private async deleteIfExpired(
        filename: string,
        nowMs: number
    ): Promise<boolean> {
        const filePath = path.join(UPLOADS_DIR, path.basename(filename));
        let stat: Awaited<ReturnType<typeof fs.stat>>;
        try {
            stat = await fs.stat(filePath);
        } catch {
            // The file went away (or cannot be read) since readdir; nothing to delete.
            return false;
        }
        if (nowMs - stat.mtimeMs <= reportArtifactTtlMs()) return false;
        await fs.unlink(filePath).catch((error) => {
            this.logger.warn('report cleanup: unlink failed for %s', filename, {
                err: error
            });
        });
        return true;
    }
}
