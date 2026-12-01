// One-shot, idempotent: rows already holding asset UUIDs are skipped

import fs from 'node:fs/promises';
import path from 'node:path';

import {Injectable} from '@nestjs/common';
import {queryRows} from '@platform/database/PostgresProvider';
import {getLogger} from '@platform/shared/services/logging/logger';

import {createOrFindAsset} from '../../../adapters/repositories/asset/assetRepository';
import {
    inferContentType,
    TABLES
} from '../../utils/placesDashboardsImageMigration.util';
import {AssetStorage} from './assetStorage';
import {assetRoot} from './placesDashboardsAssetPaths.service';

import type {
    ImageMigrationResult,
    ImageMigrationTableResult
} from '../../types/placesDashboardsImageMigration.types';
import type {
    LegacyRow,
    TableSpec
} from '../../types/placesDashboardsImageMigrationAsset.types';

const UUID_RE =
    /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

// Old files sit at either prefix; only this migration reads them, runtime does not
const SOURCE_URL_PREFIXES = [
    '/uploads/visual-assets/',
    '/uploads/virtual-images/'
];

type Bucket = keyof Omit<ImageMigrationTableResult, 'table' | 'scanned'>;

interface MigrationOutcome {
    bucket: Bucket;
    uuid?: string;
}

/** What ImageMigration offers its takers. */
interface ImageMigrationContract
    extends Pick<ImageMigration, 'runImageMigration'> {}

@Injectable()
export class ImageMigration implements ImageMigrationContract {
    private readonly logger = getLogger('image-migration');

    constructor(private readonly assetStorage: AssetStorage) {}

    // Cache by (org, url) so later rows for the same file resolve after the first unlinks it
    private async ensureAssetFor(
        organizationId: string,
        legacyUrl: string,
        context: string,
        actor: string,
        cache: Map<string, string>
    ): Promise<MigrationOutcome> {
        const cacheKey = `${organizationId}::${legacyUrl}`;
        const cached = cache.get(cacheKey);
        if (cached) return {bucket: 'migrated', uuid: cached};
        const sourcePath = ImageMigration.resolveSourceDiskPath(legacyUrl);
        if (!sourcePath) return {bucket: 'failed'};
        let bytes: Buffer;
        try {
            bytes = await fs.readFile(sourcePath);
        } catch (err) {
            const code = (err as NodeJS.ErrnoException).code;
            if (code === 'ENOENT') return {bucket: 'fileMissing'};
            this.logger.warn(
                'source file read failed path=%s err=%s',
                sourcePath,
                err
            );
            return {bucket: 'failed'};
        }
        const saved = await this.assetStorage.saveAssetToLibrary({
            organizationId,
            contentType: inferContentType(legacyUrl),
            bytes
        });
        const asset = await createOrFindAsset({
            organizationId,
            filePath: saved.filePath,
            sha256: saved.sha256,
            contentType: saved.contentType,
            sizeBytes: saved.sizeBytes,
            label: null,
            uploadedBy: `migration:${actor}`,
            context
        });
        cache.set(cacheKey, asset.id);
        await fs.unlink(sourcePath).catch(() => {
            // File SoT is now the library entry.
        });
        return {bucket: 'migrated', uuid: asset.id};
    }

    private async migrateTable(
        spec: TableSpec,
        actor: string,
        cache: Map<string, string>
    ): Promise<ImageMigrationTableResult> {
        const result: ImageMigrationTableResult = {
            table: spec.name,
            scanned: 0,
            alreadyUuid: 0,
            migrated: 0,
            fileMissing: 0,
            failed: 0
        };
        const rows = await queryRows<LegacyRow>(spec.selectSql);
        for (const row of rows) {
            result.scanned++;
            if (UUID_RE.test(row.value)) {
                result.alreadyUuid++;
                continue;
            }
            try {
                const outcome = await this.ensureAssetFor(
                    row.organization_id,
                    row.value,
                    spec.context,
                    actor,
                    cache
                );
                if (outcome.bucket !== 'migrated' || !outcome.uuid) {
                    result[outcome.bucket]++;
                    continue;
                }
                const {sql, params} = spec.updateSql(outcome.uuid, row);
                await queryRows(sql, params);
                result.migrated++;
            } catch (err) {
                this.logger.warn(
                    'migration row failed table=%s org=%s value=%s err=%s',
                    spec.name,
                    row.organization_id,
                    row.value,
                    err
                );
                result.failed++;
            }
        }
        return result;
    }

    async runImageMigration(actor: string): Promise<ImageMigrationResult> {
        const startedAt = new Date().toISOString();
        // Shared across tables so one read+unlink covers all references.
        const cache = new Map<string, string>();
        const tables: ImageMigrationTableResult[] = [];
        for (const spec of TABLES) {
            tables.push(await this.migrateTable(spec, actor, cache));
        }
        return {
            actor,
            startedAt,
            finishedAt: new Date().toISOString(),
            tables
        };
    }

    // Returns null on traversal or paths outside the two source upload prefixes
    private static resolveSourceDiskPath(filePath: string): string | null {
        if (!SOURCE_URL_PREFIXES.some((p) => filePath.startsWith(p)))
            return null;
        const root = path.resolve(assetRoot(), '..');
        const absolute = path.resolve(root, filePath.slice('/uploads/'.length));
        if (absolute === root || !absolute.startsWith(`${root}${path.sep}`)) {
            return null;
        }
        return absolute;
    }
}
