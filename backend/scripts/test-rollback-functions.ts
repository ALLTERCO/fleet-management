// Rollback check: after an image-only rollback the older app runs against the
// upgraded schema. Builds the baseline schema and the upgraded schema (baseline,
// then current) and, for every database function the baseline source names,
// fails when the stored procedure bridge could no longer call it: the function
// is gone, or it gained an argument without a NULL default. Other signature
// changes (types, result columns) are printed for review.
//
//   FM_PG_TEST_URL               admin URL of a disposable TimescaleDB server
//   FM_ROLLBACK_BASELINE_REF     git ref of the release rolled back to
//   cd backend && npx tsx --import ./test/_runtimeMetadataEnv.ts scripts/test-rollback-functions.ts
// (the bridge module loads runtime config, which needs those defaults)
//
// shortcut: finds names written as 'schema.name' literals only; a name built at
// runtime is not seen, and tables or views the older app reads are not compared.
import {execFileSync} from 'node:child_process';
import {cpSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

import {Client} from 'pg';

import {LINKED_SCHEMAS} from '../src/platform/config/migrationLayout';
import {buildStoredProcedureCatalog} from '../src/platform/database/utils/databaseStoredProcedureBinding.util';
import {
    type StoredProcedureCatalogRow,
    type StoredProcedureDefinition
} from '../src/platform/database/types/databaseStoredProcedureBridge.types';
import {
    type PgConfig,
    pgConfigFromUrl,
    prepareDatabase,
    recreateDatabase
} from './migrationTestDb';

const DB_URL = process.env.FM_PG_TEST_URL;
const BASELINE_REF = process.env.FM_ROLLBACK_BASELINE_REF;
const BACKEND_DIR = process.cwd();
const REPO_ROOT = join(BACKEND_DIR, '..');
const MIG_SUBTREE = 'backend/db/migration/postgresql';
const BASELINE_DB = 'fm_rollback_baseline';
const UPGRADED_DB = 'fm_rollback_upgraded';

// The bridge's catalog columns plus a readable signature.
const CATALOG_SQL = `
SELECT n.nspname AS schema,
       p.proname AS name,
       p.proargnames AS argnames,
       p.proargmodes AS argmodes,
       p.proargnames[p.pronargs - p.pronargdefaults + 1:p.pronargs] AS optargnames,
       pg_get_expr(p.proargdefaults, 0) AS optargdefaults,
       pg_get_function_identity_arguments(p.oid)
           || ' -> ' || pg_get_function_result(p.oid) AS signature
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = ANY($1)`;

interface Catalog {
    definitions: ReadonlyMap<string, StoredProcedureDefinition>;
    signatures: Map<string, Set<string>>;
}

function dbUrl(admin: string, name: string): string {
    const url = new URL(admin);
    url.pathname = `/${name}`;
    return url.toString();
}

// The upgrade gate's worker applies one tree per process.
function apply(backendRoot: string, url: string): void {
    execFileSync('npx', ['tsx', 'scripts/test-migrations-upgrade.ts'], {
        cwd: BACKEND_DIR,
        stdio: 'inherit',
        env: {
            ...process.env,
            FM_PG_TEST_URL: url,
            FM_MIG_APPLY_ROOT: backendRoot
        }
    });
}

function extractBaseline(ref: string, root: string): string {
    execFileSync(
        'bash',
        ['-c', `git archive ${ref} ${MIG_SUBTREE} | tar -x -C ${root}`],
        {cwd: REPO_ROOT, stdio: 'inherit'}
    );
    return join(root, 'backend');
}

async function readCatalog(config: PgConfig): Promise<Catalog> {
    const client = new Client(config);
    await client.connect();
    try {
        const {rows} = await client.query<
            StoredProcedureCatalogRow & {signature: string}
        >(CATALOG_SQL, [LINKED_SCHEMAS]);
        const signatures = new Map<string, Set<string>>();
        for (const row of rows) {
            const key = `${row.schema}.${row.name}`;
            signatures.set(
                key,
                (signatures.get(key) ?? new Set()).add(row.signature)
            );
        }
        return {
            definitions: buildStoredProcedureCatalog(rows, '.'),
            signatures
        };
    } finally {
        await client.end();
    }
}

function namesInSource(ref: string): Set<string> {
    const pattern = `(${LINKED_SCHEMAS.join('|')})\\.[a-z_0-9]+`;
    const out = execFileSync(
        'git',
        ['grep', '-ohE', pattern, ref, '--', 'backend/src'],
        {cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024}
    );
    return new Set(out.split('\n').filter(Boolean));
}

// Arguments the bridge would refuse to fill for a caller written for `before`.
function newRequiredArguments(
    before: StoredProcedureDefinition,
    after: StoredProcedureDefinition
): string[] {
    return after.inputNames.filter(
        (name) =>
            !before.inputNames.includes(name) &&
            !after.nullableDefaultNames.has(name)
    );
}

async function buildDatabases(admin: string, ref: string): Promise<void> {
    const adminConfig = pgConfigFromUrl(admin);
    const root = mkdtempSync(join(tmpdir(), 'fm-rollback-'));
    try {
        const backendRoot = extractBaseline(ref, root);
        for (const db of [BASELINE_DB, UPGRADED_DB]) {
            await recreateDatabase(adminConfig, db);
            await prepareDatabase({...adminConfig, database: db});
        }
        apply(backendRoot, dbUrl(admin, BASELINE_DB));
        apply(backendRoot, dbUrl(admin, UPGRADED_DB));
        // Same path as the baseline, so the ledger skips what already ran.
        const tree = join(root, MIG_SUBTREE);
        rmSync(tree, {recursive: true, force: true});
        cpSync(join(BACKEND_DIR, 'db/migration/postgresql'), tree, {
            recursive: true
        });
        apply(backendRoot, dbUrl(admin, UPGRADED_DB));
    } finally {
        rmSync(root, {recursive: true, force: true});
    }
}

async function main(admin: string, ref: string): Promise<void> {
    await buildDatabases(admin, ref);
    const adminConfig = pgConfigFromUrl(admin);
    const before = await readCatalog({...adminConfig, database: BASELINE_DB});
    const after = await readCatalog({...adminConfig, database: UPGRADED_DB});
    const called = [...namesInSource(ref)]
        .filter((name) => before.definitions.has(name))
        .sort();
    let broken = 0;
    for (const name of called) {
        const old = before.definitions.get(name);
        const now = after.definitions.get(name);
        if (!old) continue;
        if (!now) {
            broken += 1;
            console.log(JSON.stringify({broken: 'missing', name}));
            continue;
        }
        const required = newRequiredArguments(old, now);
        if (required.length > 0) {
            broken += 1;
            console.log(
                JSON.stringify({broken: 'new_required', name, required})
            );
            continue;
        }
        const was = [...(before.signatures.get(name) ?? [])];
        const is = after.signatures.get(name) ?? new Set();
        if (was.some((signature) => !is.has(signature))) {
            console.log(JSON.stringify({review: name, was, is: [...is]}));
        }
    }
    console.log(
        `[rollback-functions] ${ref}: ${called.length} called functions, ${broken} broken`
    );
    if (broken > 0) process.exit(1);
}

if (!DB_URL || !BASELINE_REF) {
    console.error(
        '[rollback-functions] set FM_PG_TEST_URL and FM_ROLLBACK_BASELINE_REF'
    );
    process.exit(2);
}
main(DB_URL, BASELINE_REF).catch((err) => {
    console.error('[rollback-functions] FAILED:', err.message ?? err);
    process.exit(1);
});
