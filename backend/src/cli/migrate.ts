import {
    LINKED_SCHEMAS,
    MIGRATION_DIRS
} from '../platform/config/migrationLayout';
import {tuning} from '../platform/config/tuning';
import {runMigrationsUnderLock} from '../platform/database/PostgresProvider';
import {PostgresRuntime} from '../platform/database/services/databasePostgresRuntime.service';
import {DatabaseRuntimePrivileges} from '../platform/database/services/databaseRuntimePrivileges.service';
import {
    readyPostgresRuntime,
    setPostgresRuntime
} from '../platform/database/services/ports/postgresRuntime.slot';

async function main(): Promise<void> {
    // The migrator runs outside Nest, so it fills the database runtime slot itself.
    setPostgresRuntime(new PostgresRuntime());
    const privileges = new DatabaseRuntimePrivileges();
    const [host, database, runtime, grafana, mode] = process.argv.slice(2);
    if (
        !host ||
        !database ||
        !runtime ||
        (mode !== undefined && mode !== '--check-online')
    ) {
        throw new Error('DATABASE_MIGRATOR_CONFIGURATION_REQUIRED');
    }
    const connection = {
        host,
        database,
        user: 'postgres',
        connectionTimeoutMillis: tuning.db.connectionTimeoutMs,
        statement_timeout: tuning.db.migrationStatementTimeoutMs
    };
    if (mode === '--check-online') {
        await privileges.assertOnlineMigrationCompatible(connection);
        return;
    }
    await runMigrationsUnderLock({
        connection,
        schema: 'migration',
        cwd: [...MIGRATION_DIRS],
        link: {schemas: [...LINKED_SCHEMAS]}
    });
    await privileges.reconcileRuntimePrivileges(
        connection,
        runtime,
        grafana || undefined
    );
}

main().then(
    () => process.exit(0),
    (error: unknown) => {
        console.error(
            error instanceof Error ? error.message : 'DATABASE_MIGRATION_FAILED'
        );
        process.exit(1);
    }
);
