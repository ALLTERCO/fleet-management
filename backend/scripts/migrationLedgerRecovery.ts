import {createHash} from 'node:crypto';
import {readdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';

import createMigrationTables from 'migration-collection/lib/postgres/queries/createTables';

import {MIGRATION_DIRS} from '../src/platform/config/migrationLayout';
import {
    MIGRATION_ADVISORY_LOCK_KEY,
    migrationLedgerTable,
    normalizeMigrationLedgerName,
    pgIdentifier
} from '../src/platform/database/utils/databaseMigrationLedger.util';
import {
    type JsonSchema,
    ValidationError,
    validateParams
} from '../src/platform/rpc/utils/validation';
import {schemaFingerprintWithClient} from './migrationTestDb';

import type {Client} from 'pg';

interface LedgerEntry {
    name: string;
    batch: number;
    time: string;
}

export interface MigrationLedgerSnapshot {
    format: 1;
    database: string;
    databaseOid: string;
    clusterIdentifier: string;
    schema: string;
    schemaHash: string;
    sourceHash: string;
    entries: LedgerEntry[];
}

const SNAPSHOT_SCHEMA: JsonSchema = {
    type: 'object',
    additionalProperties: false,
    required: [
        'format',
        'database',
        'databaseOid',
        'clusterIdentifier',
        'schema',
        'schemaHash',
        'sourceHash',
        'entries'
    ],
    properties: {
        format: {type: 'integer', enum: [1]},
        database: {
            type: 'string',
            pattern: '^[A-Za-z0-9_][A-Za-z0-9_.-]*$',
            maxLength: 63
        },
        databaseOid: {type: 'string', pattern: '^[0-9]+$'},
        clusterIdentifier: {type: 'string', pattern: '^[0-9]+$'},
        schema: {
            type: 'string',
            pattern: '^[A-Za-z_][A-Za-z0-9_]*$',
            maxLength: 63
        },
        schemaHash: {type: 'string', pattern: '^[a-f0-9]{64}$'},
        sourceHash: {type: 'string', pattern: '^[a-f0-9]{64}$'},
        entries: {
            type: 'array',
            minItems: 1,
            maxItems: 10000,
            items: {
                type: 'object',
                additionalProperties: false,
                required: ['name', 'batch', 'time'],
                properties: {
                    name: {type: 'string', minLength: 1, maxLength: 1000},
                    batch: {type: 'integer', minimum: 0},
                    time: {type: 'string', format: 'date-time'}
                }
            }
        }
    }
};

export class MigrationLedgerRecoveryError extends Error {
    constructor(readonly code: string) {
        super(code);
        this.name = 'MigrationLedgerRecoveryError';
    }
}

function refuse(code: string): never {
    throw new MigrationLedgerRecoveryError(code);
}

export function parseMigrationLedgerSnapshot(
    value: unknown
): MigrationLedgerSnapshot {
    let snapshot: MigrationLedgerSnapshot;
    try {
        snapshot = validateParams<MigrationLedgerSnapshot>(
            value,
            SNAPSHOT_SCHEMA
        );
    } catch (error) {
        if (error instanceof ValidationError)
            refuse('MIGRATION_SNAPSHOT_INVALID');
        throw error;
    }
    const names = snapshot.entries.map((entry) =>
        normalizeMigrationLedgerName(entry.name)
    );
    if (new Set(names).size !== names.length)
        refuse('MIGRATION_SNAPSHOT_DUPLICATE');
    if (names.some((name) => !name.startsWith('db/migration/postgresql/'))) {
        refuse('MIGRATION_SNAPSHOT_INVALID');
    }
    return {
        ...snapshot,
        entries: snapshot.entries.map((entry, index) => ({
            ...entry,
            name: names[index]
        }))
    };
}

async function databaseIdentity(
    client: Client
): Promise<{database: string; databaseOid: string; clusterIdentifier: string}> {
    const {rows} = await client.query<{
        database: string;
        databaseOid: string;
        clusterIdentifier: string;
    }>(
        'SELECT current_database() AS database, oid::text AS "databaseOid", (SELECT system_identifier::text FROM pg_control_system()) AS "clusterIdentifier" FROM pg_database WHERE datname = current_database()'
    );
    return rows[0];
}

async function schemaHash(client: Client): Promise<string> {
    return createHash('sha256')
        .update(await schemaFingerprintWithClient(client))
        .digest('hex');
}

async function readEntries(
    client: Client,
    table: string
): Promise<LedgerEntry[]> {
    const {rows} = await client.query<{
        name: string;
        batch: number;
        time: Date;
    }>(`SELECT name, batch, time FROM ${table} ORDER BY name`);
    return rows.map((row) => ({
        ...row,
        name: normalizeMigrationLedgerName(row.name),
        time: row.time.toISOString()
    }));
}

function requireCompleteLedger(entries: LedgerEntry[]): void {
    const recorded = new Set(entries.map((entry) => entry.name));
    for (const directory of MIGRATION_DIRS) {
        for (const file of readdirSync(directory)) {
            if (!file.endsWith('.sql')) continue;
            const name = normalizeMigrationLedgerName(join(directory, file));
            if (!recorded.has(name)) refuse('MIGRATION_LEDGER_INCOMPLETE');
        }
    }
}

function migrationSourceHash(): string {
    const hash = createHash('sha256');
    const files = MIGRATION_DIRS.flatMap((directory) =>
        readdirSync(directory)
            .filter((name) => name.endsWith('.sql'))
            .map((name) => join(directory, name))
    ).sort();
    for (const file of files) {
        hash.update(normalizeMigrationLedgerName(file));
        hash.update('\0');
        hash.update(readFileSync(file));
        hash.update('\0');
    }
    return hash.digest('hex');
}

async function underMigrationLock<T>(
    client: Client,
    work: () => Promise<T>
): Promise<T> {
    await client.query('SELECT pg_advisory_lock($1)', [
        MIGRATION_ADVISORY_LOCK_KEY
    ]);
    try {
        await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
        try {
            const result = await work();
            await client.query('COMMIT');
            return result;
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        }
    } finally {
        await client.query('SELECT pg_advisory_unlock($1)', [
            MIGRATION_ADVISORY_LOCK_KEY
        ]);
    }
}

export async function captureMigrationLedgerSnapshot(
    client: Client,
    schema = 'migration'
): Promise<MigrationLedgerSnapshot> {
    return underMigrationLock(client, async () => {
        const identity = await databaseIdentity(client);
        const table = migrationLedgerTable(identity.database, schema);
        await client.query(`LOCK TABLE ${table} IN SHARE MODE`);
        const entries = await readEntries(client, table);
        requireCompleteLedger(entries);
        return parseMigrationLedgerSnapshot({
            format: 1,
            ...identity,
            schema,
            schemaHash: await schemaHash(client),
            sourceHash: migrationSourceHash(),
            entries
        });
    });
}

async function ensureLedgerTables(
    client: Client,
    snapshot: MigrationLedgerSnapshot
): Promise<void> {
    await client.query(
        `CREATE SCHEMA IF NOT EXISTS ${pgIdentifier(snapshot.schema)}`
    );
    const sql = createMigrationTables({
        database: snapshot.database,
        schema: snapshot.schema
    });
    for (const [index, name] of [
        'migration.list',
        'migration.locks'
    ].entries()) {
        const table = `${pgIdentifier(snapshot.schema)}.${pgIdentifier(name)}`;
        const {rows} = await client.query<{present: boolean}>(
            'SELECT to_regclass($1) IS NOT NULL AS present',
            [table]
        );
        if (!rows[0].present) await client.query(sql[index]);
    }
}

function missingEntries(
    snapshot: MigrationLedgerSnapshot,
    current: LedgerEntry[]
): LedgerEntry[] {
    const expected = new Map(
        snapshot.entries.map((entry) => [entry.name, entry])
    );
    for (const entry of current) {
        const saved = expected.get(entry.name);
        if (!saved || saved.batch !== entry.batch || saved.time !== entry.time)
            refuse('MIGRATION_LEDGER_CONFLICT');
    }
    const existing = new Set(current.map((entry) => entry.name));
    return snapshot.entries.filter((entry) => !existing.has(entry.name));
}

export async function restoreMigrationLedgerSnapshot(
    client: Client,
    value: unknown
): Promise<number> {
    const snapshot = parseMigrationLedgerSnapshot(value);
    requireCompleteLedger(snapshot.entries);
    if (migrationSourceHash() !== snapshot.sourceHash)
        refuse('MIGRATION_SOURCE_MISMATCH');
    return underMigrationLock(client, async () => {
        const identity = await databaseIdentity(client);
        if (
            identity.database !== snapshot.database ||
            identity.databaseOid !== snapshot.databaseOid ||
            identity.clusterIdentifier !== snapshot.clusterIdentifier
        )
            refuse('MIGRATION_DATABASE_MISMATCH');
        if ((await schemaHash(client)) !== snapshot.schemaHash)
            refuse('MIGRATION_SCHEMA_MISMATCH');
        await ensureLedgerTables(client, snapshot);
        const table = migrationLedgerTable(snapshot.database, snapshot.schema);
        await client.query(`LOCK TABLE ${table} IN ACCESS EXCLUSIVE MODE`);
        const missing = missingEntries(
            snapshot,
            await readEntries(client, table)
        );
        if (missing.length === 0) return 0;
        const result = await client.query(
            `INSERT INTO ${table} (name, batch, time) SELECT name, batch, time FROM jsonb_to_recordset($1::jsonb) AS saved(name text, batch integer, time timestamptz)`,
            [JSON.stringify(missing)]
        );
        return result.rowCount ?? 0;
    });
}
