import {readdirSync} from 'node:fs';
import {join} from 'node:path';

import {Injectable} from '@nestjs/common';
import {Client, type ClientConfig} from 'pg';

import {envInt} from '../../config/envReader';
import {LINKED_SCHEMAS} from '../../config/migrationLayout';
import {DatabasePrivilegeError} from '../types/databasePrivilegeError.types';
import {
    MIGRATION_ADVISORY_LOCK_KEY,
    normalizeMigrationLedgerName,
    pgIdentifier
} from '../utils/databaseMigrationLedger.util';
import {
    grantMaintenanceAccess,
    grantReader,
    prepareRoles,
    reconcileSchemas,
    takeOwnership
} from '../utils/databaseRuntimeGrants.util';

/** What DatabaseRuntimePrivileges offers its takers. */
export interface DatabaseRuntimePrivilegesContract
    extends Pick<
        DatabaseRuntimePrivileges,
        | 'expectedMigrationNames'
        | 'verifyRuntimeDatabase'
        | 'assertOnlineMigrationCompatible'
        | 'reconcileRuntimePrivileges'
    > {}

/** Checks and reconciles the runtime, owner and reader roles of one database. */
@Injectable()
export class DatabaseRuntimePrivileges
    implements DatabaseRuntimePrivilegesContract
{
    public expectedMigrationNames(directories: readonly string[]): string[] {
        return directories
            .flatMap((directory) =>
                readdirSync(directory)
                    .filter((file) => file.endsWith('.sql'))
                    .map((file) =>
                        normalizeMigrationLedgerName(join(directory, file))
                    )
            )
            .sort();
    }

    public async verifyRuntimeDatabase(
        connection: ClientConfig,
        directories: readonly string[]
    ): Promise<void> {
        const client = new Client({
            ...connection,
            statement_timeout:
                connection.statement_timeout ??
                envInt('FM_DB_QUERY_STATEMENT_TIMEOUT_MS', 30_000, 0)
        });
        try {
            await client.connect();
            await client.query('SELECT pg_advisory_lock($1)', [
                MIGRATION_ADVISORY_LOCK_KEY
            ]);
            const {rows} = await client.query<{unsafe: boolean}>(`
                SELECT r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication
                       OR r.rolbypassrls
                       OR has_database_privilege(current_user, current_database(), 'CREATE')
                       OR EXISTS (SELECT 1 FROM pg_namespace n WHERE n.nspname NOT LIKE 'pg_temp_%' AND n.nspname NOT LIKE 'pg_toast_temp_%' AND has_schema_privilege(current_user, n.oid, 'CREATE'))
                       OR EXISTS (SELECT 1 FROM pg_auth_members WHERE member = r.oid)
                       OR EXISTS (SELECT 1 FROM pg_database WHERE datdba = r.oid)
                       OR EXISTS (SELECT 1 FROM pg_namespace WHERE nspowner = r.oid)
                       OR EXISTS (SELECT 1 FROM pg_class WHERE relowner = r.oid)
                       OR EXISTS (SELECT 1 FROM pg_proc WHERE proowner = r.oid) AS unsafe
                  FROM pg_roles r WHERE rolname = current_user`);
            if (rows.length !== 1 || rows[0].unsafe)
                throw new DatabasePrivilegeError(
                    'DATABASE_RUNTIME_ROLE_UNSAFE'
                );
            const ledger = await client.query<{name: string}>(
                'SELECT name FROM migration."migration.list"'
            );
            const actual = ledger.rows
                .map((row) => normalizeMigrationLedgerName(row.name))
                .sort();
            const expected = this.expectedMigrationNames(directories);
            if (
                actual.length !== expected.length ||
                actual.some((name, index) => name !== expected[index])
            ) {
                throw new DatabasePrivilegeError(
                    'DATABASE_MIGRATION_LEDGER_MISMATCH'
                );
            }
        } finally {
            await client.end();
        }
    }

    public async assertOnlineMigrationCompatible(
        connection: ClientConfig
    ): Promise<void> {
        const client = new Client(connection);
        try {
            await client.connect();
            const ledger = await client.query<{name: string}>(
                'SELECT name FROM migration."migration.list"'
            );
            if (
                !ledger.rows.some(
                    (row) =>
                        normalizeMigrationLedgerName(row.name) ===
                        'db/migration/postgresql/organization/20313_credential_digest_encryption.sql'
                )
            ) {
                throw new DatabasePrivilegeError(
                    'DATABASE_OFFLINE_SECURITY_TRANSITION_REQUIRED'
                );
            }
        } finally {
            await client.end();
        }
    }

    // The runtime, owner and reader role names must be distinct and fit a role name.
    private assertRoleNames(
        runtime: string,
        owner: string,
        reader: string | undefined
    ): void {
        if (
            !runtime ||
            Buffer.byteLength(owner) > 63 ||
            reader === runtime ||
            reader === owner
        ) {
            throw new DatabasePrivilegeError('DATABASE_RUNTIME_ROLE_INVALID');
        }
    }

    public async reconcileRuntimePrivileges(
        connection: ClientConfig,
        runtime: string,
        reader?: string
    ): Promise<void> {
        const owner = `${runtime}_owner`;
        this.assertRoleNames(runtime, owner, reader);
        const client = new Client(connection);
        const userIdent = pgIdentifier(runtime);
        const ownerIdent = pgIdentifier(owner);
        try {
            await client.connect();
            await client.query('BEGIN');
            await client.query('SELECT pg_advisory_xact_lock($1)', [
                MIGRATION_ADVISORY_LOCK_KEY
            ]);
            const databaseIdent = await prepareRoles(
                client,
                runtime,
                reader,
                (code) => new DatabasePrivilegeError(code)
            );
            await takeOwnership(client, databaseIdent, userIdent, ownerIdent);
            await reconcileSchemas(
                client,
                LINKED_SCHEMAS,
                userIdent,
                ownerIdent
            );
            await grantMaintenanceAccess(client, userIdent);
            if (reader) {
                await grantReader(
                    client,
                    reader,
                    databaseIdent,
                    LINKED_SCHEMAS
                );
            }
            await client.query('COMMIT');
        } catch (error) {
            await client.query('ROLLBACK').catch(() => undefined);
            throw error;
        } finally {
            await client.end();
        }
    }
}
