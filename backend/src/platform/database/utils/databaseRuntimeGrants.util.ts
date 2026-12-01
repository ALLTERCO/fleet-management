// SQL steps that bring one database's roles, ownership and grants to the runtime/owner/reader layout.
// Each step runs on the caller's open transaction; schema names come in as a parameter.

import {pgIdentifier} from './databaseMigrationLedger.util';

import type {Client} from 'pg';

type Sql = Pick<Client, 'query'>;

/** Builds the error a refused role check throws; the caller owns the error class. */
export type RefuseWith = (code: string) => Error;

/** Checks the operator, runtime and owner roles, rebuilds the owner role and its memberships; returns the quoted database name. */
export async function prepareRoles(
    client: Sql,
    runtime: string,
    readerRole: string | undefined,
    refuse: RefuseWith
): Promise<string> {
    const owner = `${runtime}_owner`;
    const {rows: identity} = await client.query<{
        current_user: string;
        current_database: string;
    }>('SELECT current_user, current_database()');
    if (
        runtime === identity[0].current_user ||
        readerRole === identity[0].current_user
    )
        throw refuse('DATABASE_OPERATOR_ROLE_REQUIRED');
    const databaseIdent = pgIdentifier(identity[0].current_database);
    const otherDatabases = await client.query(
        `SELECT 1 FROM pg_database WHERE datdba = (SELECT oid FROM pg_roles WHERE rolname = $1) AND datname <> current_database()`,
        [runtime]
    );
    if (otherDatabases.rowCount)
        throw refuse('DATABASE_RUNTIME_OWNS_OTHER_DATABASE');
    const ownerOtherDatabase = await client.query(
        `SELECT 1 FROM pg_database WHERE datdba = (SELECT oid FROM pg_roles WHERE rolname = $1) AND datname <> current_database()`,
        [owner]
    );
    if (ownerOtherDatabase.rowCount)
        throw refuse('DATABASE_OWNER_OWNS_OTHER_DATABASE');
    await rebuildOwnerRole(client, runtime, readerRole);
    return databaseIdent;
}

// Creates the owner role if missing, locks its attributes and strips every membership around it.
async function rebuildOwnerRole(
    client: Sql,
    runtime: string,
    readerRole: string | undefined
): Promise<void> {
    const owner = `${runtime}_owner`;
    const ownerIdent = pgIdentifier(owner);
    const ownerExists = await client.query(
        'SELECT 1 FROM pg_roles WHERE rolname = $1',
        [owner]
    );
    if (!ownerExists.rowCount)
        await client.query(`CREATE ROLE ${ownerIdent} NOLOGIN`);
    await client.query(
        `ALTER ROLE ${ownerIdent} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`
    );
    for (const role of [runtime, ...(readerRole ? [readerRole] : []), owner]) {
        const memberships = await client.query<{name: string}>(
            `SELECT parent.rolname AS name FROM pg_auth_members m JOIN pg_roles parent ON parent.oid = m.roleid JOIN pg_roles member ON member.oid = m.member WHERE member.rolname = $1`,
            [role]
        );
        for (const membership of memberships.rows)
            await client.query(
                `REVOKE ${pgIdentifier(membership.name)} FROM ${pgIdentifier(role)}`
            );
    }
    const ownerMembers = await client.query<{name: string}>(
        `SELECT member.rolname AS name FROM pg_auth_members m JOIN pg_roles parent ON parent.oid = m.roleid JOIN pg_roles member ON member.oid = m.member WHERE parent.rolname = $1`,
        [owner]
    );
    for (const member of ownerMembers.rows)
        await client.query(
            `REVOKE ${ownerIdent} FROM ${pgIdentifier(member.name)}`
        );
}

/** Hands the database and its public schema to the owner role and limits the runtime role to connect. */
export async function takeOwnership(
    client: Sql,
    databaseIdent: string,
    userIdent: string,
    ownerIdent: string
): Promise<void> {
    await client.query(`REASSIGN OWNED BY ${userIdent} TO ${ownerIdent}`);
    await client.query(
        `ALTER ROLE ${userIdent} NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`
    );
    await client.query(
        `ALTER DATABASE ${databaseIdent} OWNER TO ${ownerIdent}`
    );
    await client.query(`REVOKE ALL ON DATABASE ${databaseIdent} FROM PUBLIC`);
    await client.query(
        `GRANT CONNECT, TEMPORARY ON DATABASE ${databaseIdent} TO ${userIdent}`
    );
    await client.query(`REVOKE ALL ON SCHEMA public FROM PUBLIC, ${userIdent}`);
    await client.query(`GRANT USAGE ON SCHEMA public TO ${userIdent}`);
}

async function transferSchemaOwnership(
    client: Sql,
    schema: string,
    schemaIdent: string,
    ownerIdent: string
): Promise<void> {
    await client.query(`ALTER SCHEMA ${schemaIdent} OWNER TO ${ownerIdent}`);
    const relations = await client.query<{name: string; kind: string}>(
        `SELECT c.relname AS name, CASE WHEN EXISTS (SELECT 1 FROM timescaledb_information.continuous_aggregates ca WHERE ca.view_schema = n.nspname AND ca.view_name = c.relname) THEN 'm' ELSE c.relkind END AS kind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = $1 AND c.relkind IN ('r','p','v','m','S') AND NOT (c.relkind = 'S' AND EXISTS (SELECT 1 FROM pg_depend owned WHERE owned.classid = 'pg_class'::regclass AND owned.objid = c.oid AND owned.deptype IN ('a','i'))) AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')`,
        [schema]
    );
    for (const relation of relations.rows) {
        const kind =
            relation.kind === 'S'
                ? 'SEQUENCE'
                : relation.kind === 'v'
                  ? 'VIEW'
                  : relation.kind === 'm'
                    ? 'MATERIALIZED VIEW'
                    : 'TABLE';
        await client.query(
            `ALTER ${kind} ${schemaIdent}.${pgIdentifier(relation.name)} OWNER TO ${ownerIdent}`
        );
    }
    const routines = await client.query<{
        signature: string;
        kind: string;
    }>(
        `SELECT p.oid::regprocedure::text AS signature, p.prokind AS kind FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = $1 AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')`,
        [schema]
    );
    for (const routine of routines.rows) {
        const kind = routine.kind === 'p' ? 'PROCEDURE' : 'FUNCTION';
        await client.query(
            `ALTER ${kind} ${routine.signature} OWNER TO ${ownerIdent}`
        );
    }
}

async function grantSchemaToRuntime(
    client: Sql,
    schemaIdent: string,
    userIdent: string
): Promise<void> {
    await client.query(
        `REVOKE ALL ON SCHEMA ${schemaIdent} FROM PUBLIC, ${userIdent}`
    );
    await client.query(
        `REVOKE ALL ON ALL TABLES IN SCHEMA ${schemaIdent} FROM PUBLIC, ${userIdent}`
    );
    await client.query(
        `REVOKE ALL ON ALL SEQUENCES IN SCHEMA ${schemaIdent} FROM PUBLIC, ${userIdent}`
    );
    await client.query(
        `REVOKE EXECUTE ON ALL ROUTINES IN SCHEMA ${schemaIdent} FROM PUBLIC`
    );
    await client.query(`GRANT USAGE ON SCHEMA ${schemaIdent} TO ${userIdent}`);
    await client.query(
        `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${schemaIdent} TO ${userIdent}`
    );
    await client.query(
        `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ${schemaIdent} TO ${userIdent}`
    );
    await client.query(
        `GRANT EXECUTE ON ALL ROUTINES IN SCHEMA ${schemaIdent} TO ${userIdent}`
    );
}

/** Moves every object of each linked schema to the owner role and grants the runtime role its working rights. */
export async function reconcileSchemas(
    client: Sql,
    schemas: readonly string[],
    userIdent: string,
    ownerIdent: string
): Promise<void> {
    for (const schema of schemas) {
        const schemaIdent = pgIdentifier(schema);
        await transferSchemaOwnership(client, schema, schemaIdent, ownerIdent);
        await grantSchemaToRuntime(client, schemaIdent, userIdent);
    }
}

/** Grants the runtime role the maintenance and migration-ledger access it needs. */
export async function grantMaintenanceAccess(
    client: Sql,
    userIdent: string
): Promise<void> {
    await client.query(
        `GRANT MAINTAIN ON device.list, organization.group_members, organization.location_assignments, organization.locations, organization.tag_assignments, organization.tags TO ${userIdent}`
    );
    await client.query(
        `REVOKE ALL ON SCHEMA migration FROM PUBLIC, ${userIdent}`
    );
    await client.query(
        `REVOKE ALL ON ALL TABLES IN SCHEMA migration FROM PUBLIC, ${userIdent}`
    );
    await client.query(`GRANT USAGE ON SCHEMA migration TO ${userIdent}`);
    await client.query(
        `GRANT SELECT ON migration."migration.list" TO ${userIdent}`
    );
    await client.query(
        'UPDATE _timescaledb_config.bgw_job SET owner = current_user::regrole WHERE owner <> current_user::regrole'
    );
}

/** Gives the read-only reporting role connect and select on its fixed set of relations. */
export async function grantReader(
    client: Sql,
    readerRole: string,
    databaseIdent: string,
    schemas: readonly string[]
): Promise<void> {
    const reader = pgIdentifier(readerRole);
    await client.query(
        `ALTER ROLE ${reader} NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`
    );
    await client.query(
        `GRANT CONNECT ON DATABASE ${databaseIdent} TO ${reader}`
    );
    for (const schema of schemas) {
        const ident = pgIdentifier(schema);
        await client.query(`REVOKE ALL ON SCHEMA ${ident} FROM ${reader}`);
        await client.query(
            `REVOKE ALL ON ALL TABLES IN SCHEMA ${ident} FROM ${reader}`
        );
        await client.query(
            `REVOKE EXECUTE ON ALL ROUTINES IN SCHEMA ${ident} FROM ${reader}`
        );
    }
    await client.query(
        `GRANT USAGE ON SCHEMA device, device_em, logging, timescaledb_information TO ${reader}`
    );
    await client.query(
        `GRANT SELECT ON device.list, device.mv__status_presence, device_em.energy_15min, device_em.stats_retention, logging.report_performance_observation, timescaledb_information.chunks TO ${reader}`
    );
}
