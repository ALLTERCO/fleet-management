export interface ImageMigrationTableResult {
    table: string;
    scanned: number;
    alreadyUuid: number;
    migrated: number;
    fileMissing: number;
    failed: number;
}

export interface ImageMigrationResult {
    actor: string;
    startedAt: string;
    finishedAt: string;
    tables: ImageMigrationTableResult[];
}
