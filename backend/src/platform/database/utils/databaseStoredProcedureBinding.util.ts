// Pure pieces of the stored-procedure bridge: catalog lookup, argument binding and SQL building.

import {
    type DatabasePoolCountSource,
    type DatabasePoolStats,
    type ProcedureParams,
    StoredProcedureBridgeError,
    type StoredProcedureCatalogRow,
    type StoredProcedureDefinition
} from '../types/databaseStoredProcedureBridge.types';

import type {Pool} from 'pg';

const PROCEDURE_CATALOG_SQL = `
SELECT
    n.nspname AS schema,
    p.proname AS name,
    p.proargnames AS argnames,
    p.proargmodes AS argmodes,
    p.proargnames[p.pronargs - p.pronargdefaults + 1:p.pronargs]
        AS optargnames,
    pg_get_expr(p.proargdefaults, 0) AS optargdefaults
FROM pg_catalog.pg_namespace n
JOIN pg_catalog.pg_proc p ON p.pronamespace = n.oid
WHERE n.nspname = ANY($1::text[])
`;

function quoteIdentifier(value: string): string {
    return `"${value.replaceAll('"', '""')}"`;
}

function parseArgumentModes(raw: string[] | string | null): string[] | null {
    if (raw === null) return null;
    if (Array.isArray(raw)) return raw;
    return raw.replaceAll('{', '').replaceAll('}', '').split(',');
}

function inputArgumentNames(row: StoredProcedureCatalogRow): readonly string[] {
    if (!row.argnames) return [];
    const modes = parseArgumentModes(row.argmodes);
    if (!modes) return row.argnames;
    return row.argnames.filter((_, index) => modes[index] === 'i');
}

function nullableDefaultNames(
    row: StoredProcedureCatalogRow
): ReadonlySet<string> {
    if (!row.optargnames || !row.optargdefaults) return new Set();
    const defaults = row.optargdefaults.split(', ');
    return new Set(
        row.optargnames.filter((_, index) =>
            defaults[index]?.startsWith('NULL')
        )
    );
}

export function buildStoredProcedureDefinition(
    row: StoredProcedureCatalogRow
): StoredProcedureDefinition {
    return {
        sqlName: `${quoteIdentifier(row.schema)}.${quoteIdentifier(row.name)}`,
        inputNames: inputArgumentNames(row),
        nullableDefaultNames: nullableDefaultNames(row)
    };
}

export function buildStoredProcedureCatalog(
    rows: readonly StoredProcedureCatalogRow[],
    gluePrefix: string
): ReadonlyMap<string, StoredProcedureDefinition> {
    const procedures = new Map<string, StoredProcedureDefinition>();
    for (const row of rows) {
        procedures.set(
            `${row.schema}${gluePrefix}${row.name}`,
            buildStoredProcedureDefinition(row)
        );
    }
    return procedures;
}

export async function discoverProcedures(
    pool: Pool,
    schemas: readonly string[],
    gluePrefix: string
): Promise<ReadonlyMap<string, StoredProcedureDefinition>> {
    const result = await pool.query<StoredProcedureCatalogRow>(
        PROCEDURE_CATALOG_SQL,
        [[...schemas]]
    );
    return buildStoredProcedureCatalog(result.rows, gluePrefix);
}

export function bindStoredProcedureArguments(
    method: string,
    definition: StoredProcedureDefinition,
    params: ProcedureParams
): unknown[] {
    return definition.inputNames.map((name) => {
        const value = params[name];
        if (value !== undefined) return value;
        if (definition.nullableDefaultNames.has(name)) return null;
        throw new StoredProcedureBridgeError('DB_REQUIRED_ARGUMENT_NOT_FOUND', {
            method,
            argument: name
        });
    });
}

export function buildStoredProcedureSql(
    definition: StoredProcedureDefinition
): string {
    const placeholders = definition.inputNames
        .map((_, index) => `$${index + 1}`)
        .join(',');
    return `SELECT * FROM ${definition.sqlName}(${placeholders})`;
}

export function readDatabasePoolStats(
    source: DatabasePoolCountSource
): DatabasePoolStats {
    return Object.freeze({
        total: source.totalCount,
        idle: source.idleCount,
        waiting: source.waitingCount
    });
}

export function assertActive(stopped: boolean): void {
    if (stopped) {
        throw new StoredProcedureBridgeError('DB_BRIDGE_STOPPED');
    }
}
