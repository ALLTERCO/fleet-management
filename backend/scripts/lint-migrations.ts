// Static checks on migration SQL: signature-change without DROP, and
// cross-schema refs that sort before the referenced table/fn.

import {createHash} from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

import {ALERT_INSTANCE_STATE_SET} from '../src/modules/alerts-notifications/application/utils/alert/states';
import {MIGRATION_DIRS} from '../src/platform/config/migrationLayout';
import {
    HISTORICAL_DATA_CHANGE_EXCEPTIONS,
    HISTORICAL_INDEX_LINT_EXCEPTIONS,
    HISTORICAL_LOCK_SAFETY_EXCEPTIONS,
    HISTORICAL_REMOVAL_EXCEPTIONS
} from './migration-removal-exceptions';

const MIGRATION_ROOT = path.resolve(
    __dirname,
    '..',
    'db',
    'migration',
    'postgresql'
);

interface FunctionSignature {
    qname: string;
    args: string[];
    returns: string;
    file: string;
    line: number;
}

export interface Finding {
    code?:
        | 'function-signature'
        | 'function-removal'
        | 'historical-removal-changed';
    severity: 'error' | 'warn';
    file: string;
    line: number;
    message: string;
    fix: string;
}

interface CreateMatch {
    qname: string;
    args: string[];
    returns: string;
    line: number;
    offset: number;
}

interface DropMatch {
    qname: string;
    args: string[] | null;
    line: number;
    offset: number;
}

interface RenameMatch extends DropMatch {
    newName: string;
}

// --- SQL parsing ---------------------------------------------------------

export function splitUpDown(sql: string): {up: string; down: string} {
    const marker = /^-{2,}\s*DOWN\s*$/im;
    const parts = sql.split(marker);
    if (parts.length === 1) return {up: sql, down: ''};
    const upRaw = parts[0].replace(/^-{2,}\s*UP\s*$/im, '');
    const downRaw = parts.slice(1).join('');
    return {up: upRaw, down: downRaw};
}

// Walk forward from after an opening `(` and return the content up to the
// matching `)` plus the index just past the `)`. Handles nested parens.
function readBalancedArgs(
    src: string,
    startAfterOpen: number
): {args: string; endIndex: number} | null {
    let depth = 1;
    let i = startAfterOpen;
    for (; i < src.length; i++) {
        const ch = src[i];
        if (ch === '(') depth++;
        else if (ch === ')') {
            depth--;
            if (depth === 0) {
                return {args: src.slice(startAfterOpen, i), endIndex: i + 1};
            }
        }
    }
    return null;
}

function splitDeclarations(raw: string): string[] {
    if (!raw.trim()) return [];
    const parts: string[] = [];
    let depth = 0;
    let current = '';
    for (const ch of raw) {
        if (ch === '(') depth++;
        else if (ch === ')') depth--;
        if (ch === ',' && depth === 0) {
            parts.push(current);
            current = '';
        } else {
            current += ch;
        }
    }
    if (current.trim()) parts.push(current);
    return parts.map((part) => part.trim());
}

const TYPE_ALIASES: Record<string, string> = {
    INT: 'INTEGER',
    INT4: 'INTEGER',
    INT2: 'SMALLINT',
    INT8: 'BIGINT',
    BOOL: 'BOOLEAN',
    FLOAT4: 'REAL',
    FLOAT8: 'DOUBLE PRECISION',
    DECIMAL: 'NUMERIC',
    'CHARACTER VARYING': 'VARCHAR',
    CHAR: 'CHARACTER',
    TIMESTAMPTZ: 'TIMESTAMP WITH TIME ZONE',
    TIMETZ: 'TIME WITH TIME ZONE',
    'TIMESTAMP WITHOUT TIME ZONE': 'TIMESTAMP',
    'TIME WITHOUT TIME ZONE': 'TIME',
    'BIT VARYING': 'VARBIT'
};

function normalizeType(raw: string): string {
    const normalized = raw
        .replace(/\([^)]*\)/g, '')
        .trim()
        .replace(/\s+/g, ' ')
        .replace(/\s*\[\s*\d*\s*\]/g, '[]')
        .toUpperCase();
    const base = normalized.replace(/(?:\[\])+$/, '');
    const suffix = normalized.length > base.length ? '[]' : '';
    return `${TYPE_ALIASES[base] ?? base}${suffix}`;
}

function normalizeArgs(raw: string): string[] {
    return splitDeclarations(raw)
        .filter((part) => !/^OUT\b/i.test(part))
        .map((part) => {
            const declaration = part
                .split(/\bDEFAULT\b|=/i)[0]
                .trim()
                .replace(/^(?:IN|INOUT|VARIADIC)\s+/i, '')
                .replace(/\s*\[\s*\d*\s*\]/g, '[]')
                .replace(/\s*\(/g, '(');
            // Multiword built-in types in DROP have no parameter name to strip.
            const unnamed =
                /^(?:DOUBLE\s+PRECISION|TIMESTAMP\b|TIME\b|CHARACTER\b|CHAR\b|BIT\b|INTERVAL\b|VARCHAR\b|NUMERIC\b|DECIMAL\b)/i.test(
                    declaration
                );
            const named = declaration.match(/^([a-z_][a-z0-9_]*)\s+(.+)$/i);
            return normalizeType(named && !unnamed ? named[2] : declaration);
        });
}

function normalizeReturns(bodyHead: string | undefined): string {
    if (!bodyHead) return '';
    const m = bodyHead.match(/\bRETURNS\b([\s\S]*)$/i);
    if (!m) return '';
    const returns = m[1].trim();
    const table = returns.match(/^TABLE\s*\(/i);
    if (!table) return normalizeType(returns);
    const columns = readBalancedArgs(returns, table[0].length);
    if (!columns) return normalizeType(returns);
    return `TABLE(${splitDeclarations(columns.args)
        .map((column) => {
            const named = column.match(/^([a-z_][a-z0-9_]*)\s+(.+)$/i);
            return named
                ? `${named[1].toUpperCase()} ${normalizeType(named[2])}`
                : column;
        })
        .join(',')})`;
}

function normalizeOutputArgs(raw: string): string {
    return splitDeclarations(raw)
        .filter((part) => /^(?:OUT|INOUT)\s+/i.test(part))
        .map((part) => {
            const declaration = part.replace(/^(?:OUT|INOUT)\s+/i, '');
            const named = declaration.match(/^([a-z_][a-z0-9_]*)\s+(.+)$/i);
            return named
                ? `${named[1].toUpperCase()} ${normalizeType(named[2])}`
                : normalizeType(declaration);
        })
        .join(',');
}

const FN_HEADER_RE =
    /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+([a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*)\s*\(/gi;
const FN_TERM_RE = /\bAS\b|\bLANGUAGE\b/i;

function findCreates(block: string): CreateMatch[] {
    const out: CreateMatch[] = [];
    FN_HEADER_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = FN_HEADER_RE.exec(block))) {
        const argsStart = m.index + m[0].length;
        const args = readBalancedArgs(block, argsStart);
        if (!args) continue;
        const tail = block.slice(args.endIndex);
        const termMatch = tail.match(FN_TERM_RE);
        const bodyHead = termMatch
            ? tail.slice(0, termMatch.index)
            : tail.slice(0, 200);
        out.push({
            qname: m[1].toLowerCase(),
            args: normalizeArgs(args.args),
            returns: `${normalizeReturns(bodyHead)}|${normalizeOutputArgs(args.args)}`,
            line: block.slice(0, m.index).split('\n').length,
            offset: m.index
        });
        FN_HEADER_RE.lastIndex = args.endIndex;
    }
    return out;
}

const DROP_HEADER_RE =
    /DROP\s+FUNCTION\s+(?:IF\s+EXISTS\s+)?([a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*)\s*(\()?/gi;

function findDrops(block: string): DropMatch[] {
    const out: DropMatch[] = [];
    DROP_HEADER_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = DROP_HEADER_RE.exec(block))) {
        let args: string[] | null = null;
        if (m[2]) {
            const argsStart = m.index + m[0].length;
            const read = readBalancedArgs(block, argsStart);
            if (read) {
                args = normalizeArgs(read.args);
                DROP_HEADER_RE.lastIndex = read.endIndex;
            }
        }
        out.push({
            qname: m[1].toLowerCase(),
            args,
            line: block.slice(0, m.index).split('\n').length,
            offset: m.index
        });
    }
    return out;
}

function findRenames(block: string): RenameMatch[] {
    const out: RenameMatch[] = [];
    const header =
        /ALTER\s+FUNCTION\s+([a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*)\s*\(/gi;
    for (const match of block.matchAll(header)) {
        const args = readBalancedArgs(block, match.index + match[0].length);
        if (!args) continue;
        const rename = block
            .slice(args.endIndex)
            .match(/^\s*RENAME\s+TO\s+([a-z_][a-z0-9_]*)/i);
        if (!rename) continue;
        out.push({
            qname: match[1].toLowerCase(),
            args: normalizeArgs(args.args),
            newName: rename[1].toLowerCase(),
            line: block.slice(0, match.index).split('\n').length,
            offset: match.index
        });
    }
    return out;
}

export function maskSqlBodiesAndComments(block: string): string {
    return block.replace(
        /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|(\$(?:[a-z_][a-z0-9_]*)?\$)[\s\S]*?\1/gi,
        (match) => match.replace(/[^\n]/g, ' ')
    );
}

// --- Linter --------------------------------------------------------------

export function loadFiles(): Array<{relPath: string; content: string}> {
    const files = MIGRATION_DIRS.flatMap((directory) => {
        const dirPath = path.resolve(__dirname, '..', directory);
        return fs
            .readdirSync(dirPath)
            .filter((file) => file.endsWith('.sql'))
            .map((file) => ({
                relPath: path.relative(
                    MIGRATION_ROOT,
                    path.join(dirPath, file)
                ),
                content: fs.readFileSync(path.join(dirPath, file), 'utf8')
            }));
    });
    return files.sort((left, right) =>
        COLLATOR.compare(basename(left.relPath), basename(right.relPath))
    );
}

function argsEqual(a: string[], b: string[]): boolean {
    if (a.length !== b.length) return false;
    return a.every((x, i) => x === b[i]);
}

function signatureKey(signature: {qname: string; args: string[]}): string {
    return `${signature.qname}(${signature.args.join(',')})`;
}

function validateBlock(
    relPath: string,
    block: string,
    blockName: 'UP' | 'DOWN',
    priorState: Map<string, FunctionSignature>,
    findings: Finding[]
) {
    if (!block.trim()) return;
    const sql = maskSqlBodiesAndComments(block);
    const statements = [
        ...findCreates(sql),
        ...findDrops(sql),
        ...findRenames(sql)
    ].sort((left, right) => left.offset - right.offset);

    for (const statement of statements) {
        if ('returns' in statement) {
            const key = signatureKey(statement);
            const prev = priorState.get(key);
            if (prev && prev.returns !== statement.returns) {
                findings.push({
                    code: 'function-signature',
                    severity: 'error',
                    file: relPath,
                    line: statement.line,
                    message: `${blockName}: CREATE OR REPLACE of ${statement.qname} changed return since ${prev.file} without preceding DROP.`,
                    fix: `Add \`DROP FUNCTION IF EXISTS ${statement.qname}(${prev.args.join(', ')});\` before the CREATE.`
                });
            }
            priorState.set(key, {...statement, file: relPath});
            continue;
        }
        for (const [key, prior] of [...priorState]) {
            if (prior.qname !== statement.qname) continue;
            if (
                statement.args !== null &&
                !argsEqual(statement.args, prior.args)
            )
                continue;
            priorState.delete(key);
            if ('newName' in statement) {
                const renamed = {
                    ...prior,
                    qname: `${prior.qname.split('.')[0]}.${statement.newName}`
                };
                priorState.set(signatureKey(renamed), renamed);
            }
        }
    }
}

// --- Cross-schema ordering check ----------------------------------------

// Schemas = migration subdirectories. Derived, not hardcoded.
function knownSchemas(): Set<string> {
    return new Set(
        fs
            .readdirSync(MIGRATION_ROOT, {withFileTypes: true})
            .filter((e) => e.isDirectory())
            .map((e) => e.name)
    );
}

const COLLATOR = new Intl.Collator(undefined, {
    numeric: true,
    sensitivity: 'base'
});

function basename(relPath: string): string {
    return path.basename(relPath);
}

/** Strip comments + string literals. */
function stripCommentsAndStrings(sql: string): string {
    return sql
        .replace(/--[^\n]*/g, '')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/'(?:''|[^'])*'/g, "''");
}

/** Strip plpgsql bodies — PG resolves them at call time, not CREATE. */
function stripPlpgsqlBodies(sql: string): string {
    const fnRe =
        /(CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION[\s\S]*?)(\$\$)([\s\S]*?)(\$\$)/gi;
    return sql.replace(fnRe, (_full, head, open, body, close) =>
        /\bLANGUAGE\s+plpgsql\b/i.test(head)
            ? `${head}${open}${close}`
            : `${head}${open}${body}${close}`
    );
}

const CREATE_TABLE_RE =
    /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)/gi;
const CREATE_FN_RE =
    /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)/gi;
const QNAME_REF_RE = /\b([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\b/gi;

function buildCreationIndex(
    files: Array<{relPath: string; content: string}>
): Map<string, string> {
    // qname.toLowerCase() → earliest basename that CREATEs it
    const idx = new Map<string, string>();
    const record = (schema: string, name: string, basename: string) => {
        const qname = `${schema}.${name}`.toLowerCase();
        const existing = idx.get(qname);
        if (!existing || COLLATOR.compare(basename, existing) < 0) {
            idx.set(qname, basename);
        }
    };
    for (const f of files) {
        const stripped = stripCommentsAndStrings(f.content);
        const bn = basename(f.relPath);
        let m: RegExpExecArray | null;
        CREATE_TABLE_RE.lastIndex = 0;
        while ((m = CREATE_TABLE_RE.exec(stripped))) record(m[1], m[2], bn);
        CREATE_FN_RE.lastIndex = 0;
        while ((m = CREATE_FN_RE.exec(stripped))) record(m[1], m[2], bn);
    }
    return idx;
}

function checkCrossSchemaOrdering(
    files: Array<{relPath: string; content: string}>,
    findings: Finding[]
): void {
    const creationIdx = buildCreationIndex(files);
    const schemas = knownSchemas();
    for (const f of files) {
        const mySchema = f.relPath.split('/')[0];
        const myBasename = basename(f.relPath);
        const stripped = stripPlpgsqlBodies(stripCommentsAndStrings(f.content));
        const {up} = splitUpDown(stripped);
        const seen = new Set<string>();
        QNAME_REF_RE.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = QNAME_REF_RE.exec(up))) {
            const schema = m[1].toLowerCase();
            const name = m[2].toLowerCase();
            const qname = `${schema}.${name}`;
            if (!schemas.has(schema)) continue;
            if (schema === mySchema) continue;
            if (seen.has(qname)) continue;
            seen.add(qname);
            const creator = creationIdx.get(qname);
            if (!creator) continue;
            if (COLLATOR.compare(creator, myBasename) > 0) {
                findings.push({
                    severity: 'error',
                    file: f.relPath,
                    line: 1,
                    message: `UP: ${qname} is created in ${creator} which sorts after this file.`,
                    fix: `Rename to basename ≥ ${creator.match(/^\d+/)?.[0] ?? '<creator>'}.`
                });
            }
        }
    }
}

// --- Additive-only check ----------------------------------------------
// UP blocks must not DROP TABLE / DROP COLUMN / RENAME. Escape hatch:
// `-- LINT-IGNORE: additive-only` on same/prior line, or anywhere in
// the first 10 lines of the UP block to exempt the whole block.

const DESTRUCTIVE_UP_RE =
    /\b(DROP\s+TABLE|DROP\s+COLUMN|RENAME\s+COLUMN|RENAME\s+TO)\b/i;
const LINT_IGNORE_ADDITIVE_RE = /LINT-IGNORE:\s*additive-only/i;

export function checkAdditiveOnly(
    files: Array<{relPath: string; content: string}>,
    findings: Finding[]
): void {
    for (const f of files) {
        const {up} = splitUpDown(f.content);
        if (!up.trim()) continue;
        const lines = up.split('\n');
        // File-scope opt-out: LINT-IGNORE in first 10 lines exempts the block.
        const fileScopeIgnore = lines
            .slice(0, 10)
            .some((l) => LINT_IGNORE_ADDITIVE_RE.test(l));
        if (fileScopeIgnore) continue;
        // Offset so Finding.line points into the original file.
        const upStartIdx = f.content.indexOf(up);
        const upLineBase =
            upStartIdx >= 0
                ? f.content.slice(0, upStartIdx).split('\n').length - 1
                : 0;
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            if (line.trim().startsWith('--')) continue;
            const code = line.split('--')[0];
            const match = code.match(DESTRUCTIVE_UP_RE);
            if (!match) continue;
            const prev = i > 0 ? lines[i - 1] : '';
            if (
                LINT_IGNORE_ADDITIVE_RE.test(line) ||
                LINT_IGNORE_ADDITIVE_RE.test(prev)
            ) {
                continue;
            }
            findings.push({
                severity: 'error',
                file: f.relPath,
                line: upLineBase + i + 1,
                message: `UP: destructive statement "${match[1]}" violates additive-only policy.`,
                fix: 'Add a new additive migration, or — for deliberate greenfield rewrites — add `-- LINT-IGNORE: additive-only` on the same or preceding line.'
            });
        }
    }
}

// A `DROP FUNCTION IF EXISTS` immediately paired with a CREATE of the same
// function is a replace and is allowed; a drop with no matching CREATE in the
// UP block removes it for good. Escape hatch: `-- LINT-IGNORE: additive-only`.
// Dynamic EXECUTE-format drops carry no static name and are out of scope.
export function checkFunctionRemovals(
    files: Array<{relPath: string; content: string}>,
    findings: Finding[]
): void {
    for (const f of files) {
        const accepted = historicalRemovals(f, findings);
        const {up} = splitUpDown(f.content);
        if (!up.trim()) continue;
        const lines = up.split('\n');
        const fileScopeIgnore = lines
            .slice(0, 10)
            .some((l) => LINT_IGNORE_ADDITIVE_RE.test(l));
        if (fileScopeIgnore) continue;
        const created = new Set(findCreates(up).map((c) => c.qname));
        const upStartIdx = f.content.indexOf(up);
        const upLineBase =
            upStartIdx >= 0
                ? f.content.slice(0, upStartIdx).split('\n').length - 1
                : 0;
        for (const drop of findDrops(up)) {
            if (created.has(drop.qname)) continue;
            if (accepted.has(drop.qname)) continue;
            const idx = drop.line - 1;
            const line = lines[idx] ?? '';
            const prev = idx > 0 ? lines[idx - 1] : '';
            if (
                LINT_IGNORE_ADDITIVE_RE.test(line) ||
                LINT_IGNORE_ADDITIVE_RE.test(prev)
            ) {
                continue;
            }
            findings.push({
                code: 'function-removal',
                severity: 'error',
                file: f.relPath,
                line: upLineBase + drop.line,
                message: `UP: DROP FUNCTION ${drop.qname} removes a function without re-creating it (violates additive-only policy).`,
                fix: 'Re-create it in the same migration, add a new additive migration, or add `-- LINT-IGNORE: additive-only` for a deliberate removal.'
            });
        }
    }
}

function sha256(content: string): string {
    return createHash('sha256').update(content).digest('hex');
}

function historicalRemovals(
    file: {relPath: string; content: string},
    findings: Finding[]
): ReadonlySet<string> {
    const exception = HISTORICAL_REMOVAL_EXCEPTIONS.find(
        (entry) => entry.path === file.relPath
    );
    if (!exception) return new Set();
    if (sha256(file.content) === exception.sha256)
        return new Set(exception.functions);
    findings.push({
        code: 'historical-removal-changed',
        severity: 'error',
        file: file.relPath,
        line: 1,
        message:
            'Reviewed historical migration content changed; its removal exception is invalid.',
        fix: 'Restore the shipped migration and put changes in a new migration.'
    });
    return new Set();
}

// --- Idempotency check ------------------------------------------------
// New migrations must use IF NOT EXISTS / IF EXISTS / OR REPLACE on bare
// DDL so partial-recovery re-runs don't error. Per-schema thresholds
// grandfather everything currently committed; the rule only applies to
// migrations added after those numbers.

const IDEMPOTENCY_GRANDFATHER: Record<string, number> = {
    device: 6401,
    logging: 6101,
    notifications: 6415,
    organization: 6103,
    ui: 20002,
    user: 20001
};

const BARE_CREATE_INDEX_RE =
    /\bCREATE\s+(?:UNIQUE\s+)?INDEX\s+(?!(?:CONCURRENTLY\s+)?IF\s+NOT\s+EXISTS)[a-z_]/i;
const BARE_ADD_COLUMN_RE = /\bADD\s+COLUMN\s+(?!IF\s+NOT\s+EXISTS)[a-z_]/i;
const LINT_IGNORE_IDEMPOTENCY_RE = /LINT-IGNORE:\s*idempotency/i;

// Nested folders such as device/em belong to their top-level schema.
function migrationScope(relPath: string): {scope: string; base: string} {
    return {scope: relPath.split('/')[0], base: path.basename(relPath)};
}

function isPinnedHistorical(
    file: {relPath: string; content: string},
    check: 'idempotency' | 'concurrent-index'
): boolean {
    const exception = HISTORICAL_INDEX_LINT_EXCEPTIONS.find(
        (entry) => entry.path === file.relPath
    );
    return (
        exception !== undefined &&
        (exception.checks as readonly string[]).includes(check) &&
        exception.sha256 === sha256(file.content)
    );
}

function migrationNumber(basename: string): number | null {
    const m = basename.match(/^(\d+)/);
    return m ? Number(m[1]) : null;
}

export function checkIdempotency(
    files: Array<{relPath: string; content: string}>,
    findings: Finding[]
): void {
    for (const f of files) {
        const {scope, base} = migrationScope(f.relPath);
        const grandfather = IDEMPOTENCY_GRANDFATHER[scope];
        const num = migrationNumber(base);
        if (grandfather === undefined || num === null) continue;
        if (num <= grandfather) continue;
        if (isPinnedHistorical(f, 'idempotency')) continue;

        const lines = f.content.split('\n');
        const fileScopeIgnore = lines
            .slice(0, 10)
            .some((l) => LINT_IGNORE_IDEMPOTENCY_RE.test(l));
        if (fileScopeIgnore) continue;

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            if (line.trim().startsWith('--')) continue;
            const code = line.split('--')[0];
            const idxMatch = code.match(BARE_CREATE_INDEX_RE);
            const colMatch = code.match(BARE_ADD_COLUMN_RE);
            if (!idxMatch && !colMatch) continue;
            const prev = i > 0 ? lines[i - 1] : '';
            if (
                LINT_IGNORE_IDEMPOTENCY_RE.test(line) ||
                LINT_IGNORE_IDEMPOTENCY_RE.test(prev)
            ) {
                continue;
            }
            const stmt = idxMatch ? 'CREATE INDEX' : 'ADD COLUMN';
            const guard = idxMatch ? 'IF NOT EXISTS' : 'IF NOT EXISTS';
            findings.push({
                severity: 'error',
                file: f.relPath,
                line: i + 1,
                message: `${stmt} without ${guard} — partial-recovery re-runs will error.`,
                fix: `Add \`${guard}\` after \`${stmt}\`, or — if the migration is intentionally non-idempotent — add \`-- LINT-IGNORE: idempotency\` on the same or preceding line.`
            });
        }
    }
}

// --- CREATE INDEX CONCURRENTLY check ----------------------------------
// Indexes on high-write tables must not block writers for the whole build.
// A plain table needs CONCURRENTLY. A TimescaleDB hypertable rejects it and
// builds one chunk at a time with WITH (timescaledb.transaction_per_chunk).
//
// Heavy-table list: PostgreSQL relations expected to grow to >>10M rows
// or to receive sustained write traffic. Keep curated — promoting a
// table here changes the index-build cadence for every future migration
// that touches it.
const HEAVY_TABLES: ReadonlySet<string> = new Set([
    'device.status',
    'logging.audit_log',
    'device_em.stats'
]);

const HEAVY_TABLE_INDEX_RE =
    /\bCREATE\s+(?:UNIQUE\s+)?INDEX\b[\s\S]{0,200}?\bON\s+([a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*)/gi;
const CONCURRENTLY_RE = /\bCONCURRENTLY\b/i;
const PER_CHUNK_RE = /\btimescaledb\.transaction_per_chunk\b/i;
const UNIQUE_INDEX_RE = /\bCREATE\s+UNIQUE\s+INDEX\b/i;
const CREATE_HYPERTABLE_RE =
    /\bcreate_hypertable\s*\(\s*'([a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*)'/gi;

export function hypertablesIn(
    files: Array<{relPath: string; content: string}>
): Set<string> {
    const tables = new Set<string>();
    for (const f of files) {
        // Strip comments only: the table name is a string literal.
        const up = splitUpDown(f.content)
            .up.replace(/--[^\n]*/g, '')
            .replace(/\/\*[\s\S]*?\*\//g, '');
        for (const m of up.matchAll(CREATE_HYPERTABLE_RE)) {
            tables.add(m[1].toLowerCase());
        }
    }
    return tables;
}

function heavyIndexProblem(
    statement: string,
    table: string,
    hypertables: ReadonlySet<string>
): {message: string; fix: string} | null {
    if (!hypertables.has(table)) {
        return CONCURRENTLY_RE.test(statement)
            ? null
            : {
                  message: `CREATE INDEX on heavy table ${table} without CONCURRENTLY — blocks writes for the build duration.`,
                  fix: 'Use `CREATE INDEX CONCURRENTLY IF NOT EXISTS …` as the only statement in its migration file. Or — for tiny tables / first-deploy seeds — add `-- LINT-IGNORE: concurrent-index` in the first 10 lines.'
              };
    }
    if (UNIQUE_INDEX_RE.test(statement)) {
        return {
            message: `CREATE UNIQUE INDEX on hypertable ${table} — TimescaleDB supports neither CONCURRENTLY nor a per-chunk build for it, so it blocks writes for the build duration.`,
            fix: 'Avoid the unique index, or add `-- LINT-IGNORE: concurrent-index` in the first 10 lines with the reason the write block is acceptable.'
        };
    }
    if (CONCURRENTLY_RE.test(statement) || !PER_CHUNK_RE.test(statement)) {
        return {
            message: `CREATE INDEX on hypertable ${table} needs a per-chunk build — TimescaleDB rejects CONCURRENTLY and a plain build blocks writes.`,
            fix: 'Use `CREATE INDEX IF NOT EXISTS … WITH (timescaledb.transaction_per_chunk)` as the only statement in its migration file.'
        };
    }
    return null;
}
const LINT_IGNORE_CONCURRENTLY_RE = /LINT-IGNORE:\s*concurrent-index/i;

// Grandfather: only enforce on migrations created after these per-schema
// numbers. Bumped when the existing migrations are reviewed + accepted
// as-is. Increase as new migrations land that follow the rule.
const CONCURRENTLY_GRANDFATHER: Record<string, number> = {
    device: 6402,
    logging: 6105,
    organization: 6135
};

export function checkCreateIndexConcurrently(
    files: Array<{relPath: string; content: string}>,
    findings: Finding[],
    hypertables: ReadonlySet<string> = hypertablesIn(loadFiles())
): void {
    for (const f of files) {
        const {scope, base} = migrationScope(f.relPath);
        const grandfather = CONCURRENTLY_GRANDFATHER[scope];
        const num = migrationNumber(base);
        if (grandfather === undefined || num === null) continue;
        if (num <= grandfather) continue;
        if (isPinnedHistorical(f, 'concurrent-index')) continue;

        const {up} = splitUpDown(f.content);
        if (!up.trim()) continue;

        const lines = up.split('\n');
        const fileScopeIgnore = lines
            .slice(0, 10)
            .some((l) => LINT_IGNORE_CONCURRENTLY_RE.test(l));
        if (fileScopeIgnore) continue;

        const upStartIdx = f.content.indexOf(up);
        const upLineBase =
            upStartIdx >= 0
                ? f.content.slice(0, upStartIdx).split('\n').length - 1
                : 0;

        const stripped = stripCommentsAndStrings(up);
        HEAVY_TABLE_INDEX_RE.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = HEAVY_TABLE_INDEX_RE.exec(stripped))) {
            const table = m[1].toLowerCase();
            if (!HEAVY_TABLES.has(table)) continue;
            const end = stripped.indexOf(';', m.index);
            const statement = stripped.slice(
                m.index,
                end < 0 ? undefined : end
            );
            const problem = heavyIndexProblem(statement, table, hypertables);
            if (!problem) continue;

            // Resolve to original-file line for the report.
            const offsetInUp = m.index;
            const line = up.slice(0, offsetInUp).split('\n').length;
            findings.push({
                severity: 'error',
                file: f.relPath,
                line: upLineBase + line,
                ...problem
            });
        }
    }
}

// The runner sends each file as one query, which Postgres runs as one
// transaction when it holds several statements. CONCURRENTLY, per-chunk
// builds and a COMMIT inside a DO block refuse to run inside a transaction.
const NO_TRANSACTION_RE =
    /\b(?:CONCURRENTLY|timescaledb\.transaction_per_chunk)\b/i;
const DO_BLOCK_RE = /\bDO\s+(?:LANGUAGE\s+\w+\s+)?(\$[a-z_]*\$)([\s\S]*?)\1/gi;
const COMMIT_RE = /\bCOMMIT\b/i;

function commitsInsideDo(up: string): boolean {
    const noComments = up
        .replace(/--[^\n]*/g, '')
        .replace(/\/\*[\s\S]*?\*\//g, '');
    return [...noComments.matchAll(DO_BLOCK_RE)].some((m) =>
        COMMIT_RE.test(m[2])
    );
}

export function checkNoTransactionStatementsAlone(
    files: Array<{relPath: string; content: string}>,
    findings: Finding[]
): void {
    for (const f of files) {
        const {up} = splitUpDown(f.content);
        const masked = maskSqlBodiesAndComments(up);
        if (!NO_TRANSACTION_RE.test(masked) && !commitsInsideDo(up)) continue;
        const statements = masked
            .split(';')
            .filter((statement) => statement.trim());
        if (statements.length <= 1) continue;
        findings.push({
            severity: 'error',
            file: f.relPath,
            message:
                'CONCURRENTLY, timescaledb.transaction_per_chunk or a COMMIT inside DO shares a migration file with other statements; the runner sends the file as one transaction, which they refuse.',
            fix: 'Move the statement to a migration file of its own.'
        });
    }
}

// Each of these takes a long ACCESS EXCLUSIVE lock (or rewrites the table) on
// a table that already holds data; a table created in the same file is empty.
const ALTER_TABLE_RE =
    /^\s*ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?("?[a-z_][a-z0-9_]*"?(?:\."?[a-z_][a-z0-9_]*"?)?)\s+([\s\S]*)$/i;
const TYPE_CHANGE_RE = /^ALTER\s+(?:COLUMN\s+)?\S+\s+(?:SET\s+DATA\s+)?TYPE\b/i;
const VOLATILE_DEFAULT_RE =
    /^ADD\s+(?:COLUMN\s+)?[\s\S]*\bDEFAULT\s+(?:clock_timestamp|random|gen_random_uuid|uuid_generate_v1mc|uuid_generate_v1|uuid_generate_v4|timeofday|nextval)\s*\(/i;
const VALIDATING_CONSTRAINT_RE =
    /^ADD\s+(?:CONSTRAINT\s+\S+\s+)?(?:FOREIGN\s+KEY|CHECK)\b/i;
const NOT_VALID_RE = /\bNOT\s+VALID\b/i;
const SET_NOT_NULL_RE = /^ALTER\s+(?:COLUMN\s+)?\S+\s+SET\s+NOT\s+NULL\b/i;
const INLINE_COLUMN_CONSTRAINT_RE =
    /^ADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?(?!(?:CONSTRAINT|CHECK|FOREIGN|UNIQUE|PRIMARY|EXCLUDE)\b)\S+\s[\s\S]*\b(?:CHECK\s*\(|REFERENCES\b)/i;
const UNIQUE_CONSTRAINT_RE =
    /^ADD\s+(?:CONSTRAINT\s+\S+\s+)?UNIQUE\b(?![\s\S]*\bUSING\s+INDEX\b)/i;
const STATEMENT_START_RE = /\b(?:ALTER\s+TABLE|INSERT\s+INTO)\b/i;
const INSERT_SELECT_RE =
    /^INSERT\s+INTO\s+("?[a-z_][a-z0-9_]*"?\."?[a-z_][a-z0-9_]*"?)[\s\S]*\bSELECT\b([\s\S]*)$/i;
const QUALIFIED_NAME_RE =
    /\b"?([a-z_][a-z0-9_]*)"?\."?([a-z_][a-z0-9_]*)"?\b/gi;

function tableKey(name: string): string {
    return name.replace(/"/g, '').toLowerCase();
}

// Top-level statements plus the statements inside each DO block, which run
// with the same locks; offsets point into the UP block.
function lockCheckedSources(
    up: string
): Array<{sql: string; offset: number; batched: boolean}> {
    const comments = up.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, (match) =>
        match.replace(/[^\n]/g, ' ')
    );
    return [
        {sql: maskSqlBodiesAndComments(up), offset: 0, batched: false},
        ...[...comments.matchAll(DO_BLOCK_RE)].map((m) => ({
            sql: maskSqlBodiesAndComments(m[2]),
            offset: (m.index ?? 0) + m[0].length - m[1].length - m[2].length,
            batched: COMMIT_RE.test(m[2])
        }))
    ];
}

function heavyCopy(statement: string): string | null {
    const insert = statement.match(INSERT_SELECT_RE);
    if (!insert) return null;
    const target = tableKey(insert[1]);
    if (HEAVY_TABLES.has(target)) return target;
    for (const m of insert[2].matchAll(QUALIFIED_NAME_RE)) {
        const source = `${m[1]}.${m[2]}`.toLowerCase();
        if (HEAVY_TABLES.has(source)) return source;
    }
    return null;
}

export function checkLockSafeDdl(
    files: Array<{relPath: string; content: string}>,
    findings: Finding[]
): void {
    for (const f of files) {
        const pinned = HISTORICAL_LOCK_SAFETY_EXCEPTIONS.find(
            (entry) => entry.path === f.relPath
        );
        if (pinned && pinned.sha256 === sha256(f.content)) continue;
        const {up} = splitUpDown(f.content);
        if (!up.trim()) continue;
        const upLineBase =
            f.content.slice(0, Math.max(0, f.content.indexOf(up))).split('\n')
                .length - 1;
        const sources = lockCheckedSources(up);
        const created = new Set(
            sources.flatMap((source) =>
                [...source.sql.matchAll(CREATE_TABLE_RE)].map((m) =>
                    tableKey(`${m[1]}.${m[2]}`)
                )
            )
        );
        const statements = sources.flatMap((source) => {
            let offset = source.offset;
            return source.sql.split(';').map((text) => {
                const start = text.search(STATEMENT_START_RE);
                const statement = {
                    text: start < 0 ? '' : text.slice(start),
                    line:
                        upLineBase +
                        up.slice(0, offset + Math.max(0, start)).split('\n')
                            .length,
                    batched: source.batched
                };
                offset += text.length + 1;
                return statement;
            });
        });
        // shortcut: trusts any validated constraint on the table to be the
        // IS NOT NULL check; read the migration when this rule is waived.
        const validated = new Set(
            statements.flatMap(({text}) => {
                const alter = text.match(ALTER_TABLE_RE);
                return alter && /\bVALIDATE\s+CONSTRAINT\b/i.test(alter[2])
                    ? [tableKey(alter[1])]
                    : [];
            })
        );
        for (const {text, line, batched} of statements) {
            const copied = batched ? null : heavyCopy(text);
            if (copied) {
                findings.push({
                    severity: 'error',
                    file: f.relPath,
                    line,
                    message: `INSERT ... SELECT on high-write table ${copied} copies every row in one transaction.`,
                    fix: 'Copy in key-range batches from a DO block that COMMITs after each batch, alone in its migration file.'
                });
                continue;
            }
            const alter = text.match(ALTER_TABLE_RE);
            if (!alter || created.has(tableKey(alter[1]))) continue;
            const actions = alter[2]
                .split(/,\s*(?=(?:ADD|ALTER|DROP|VALIDATE|RENAME)\b)/i)
                .map((action) => action.trim());
            for (const action of actions) {
                const reason = TYPE_CHANGE_RE.test(action)
                    ? 'changes a column type, which rewrites the table under an exclusive lock'
                    : VOLATILE_DEFAULT_RE.test(action)
                      ? 'adds a column with a volatile default, which rewrites the table'
                      : VALIDATING_CONSTRAINT_RE.test(action) &&
                          !NOT_VALID_RE.test(action)
                        ? 'adds a constraint that scans the whole table under a strong lock'
                        : INLINE_COLUMN_CONSTRAINT_RE.test(action)
                          ? 'adds a column with an inline CHECK or REFERENCES, which scans the whole table and cannot be NOT VALID'
                          : UNIQUE_CONSTRAINT_RE.test(action)
                            ? 'adds a UNIQUE constraint, which builds its index while blocking writes'
                            : SET_NOT_NULL_RE.test(action) &&
                                !validated.has(tableKey(alter[1]))
                              ? 'sets NOT NULL, which scans the whole table under an exclusive lock'
                              : null;
                if (!reason) continue;
                findings.push({
                    severity: 'error',
                    file: f.relPath,
                    line,
                    message: `ALTER TABLE ${alter[1]} ${reason}.`,
                    fix: 'Add a new column and backfill in batches, use a constant or stable default, add the constraint NOT VALID and VALIDATE it in a later migration (then SET NOT NULL in that migration), or build a unique index CONCURRENTLY and add the constraint USING INDEX.'
                });
            }
        }
    }
}

// A file runs as one transaction, so an ALTER TABLE keeps its lock while the
// same file rewrites rows of an existing table, however long that takes.
const DATA_CHANGE_RE =
    /\b(?:UPDATE|DELETE\s+FROM)\s+(?:ONLY\s+)?("?[a-z_][a-z0-9_]*"?\."?[a-z_][a-z0-9_]*"?)/gi;

export function checkDataChangesSeparate(
    files: Array<{relPath: string; content: string}>,
    findings: Finding[]
): void {
    for (const f of files) {
        const pinned = HISTORICAL_DATA_CHANGE_EXCEPTIONS.find(
            (entry) => entry.path === f.relPath
        );
        if (pinned && pinned.sha256 === sha256(f.content)) continue;
        const stripped = maskSqlBodiesAndComments(splitUpDown(f.content).up);
        const created = new Set(
            [...stripped.matchAll(CREATE_TABLE_RE)].map((m) =>
                tableKey(`${m[1]}.${m[2]}`)
            )
        );
        const statements = stripped.split(';');
        const altered = statements.some((statement) => {
            const alter = statement.match(ALTER_TABLE_RE);
            return alter !== null && !created.has(tableKey(alter[1]));
        });
        if (!altered) continue;
        const changed = [...stripped.matchAll(DATA_CHANGE_RE)]
            .map((m) => tableKey(m[1]))
            .filter((table) => !created.has(table));
        if (changed.length === 0) continue;
        findings.push({
            severity: 'warn',
            file: f.relPath,
            line: 1,
            message: `Changes rows of ${[...new Set(changed)].join(', ')} in the same file as an ALTER TABLE; the table lock is held for the whole data change.`,
            fix: 'Move the UPDATE/DELETE to its own migration file and change rows in small batches, each statement well under FM_MIGRATION_STATEMENT_TIMEOUT_MS.'
        });
    }
}

export function lint(files = loadFiles()): Finding[] {
    const findings: Finding[] = [];
    const upState: Map<string, FunctionSignature> = new Map();

    for (const {relPath, content} of files) {
        const {up, down} = splitUpDown(content);
        validateBlock(relPath, up, 'UP', upState, findings);
        const preDown = new Map(upState);
        validateBlock(relPath, down, 'DOWN', preDown, findings);
    }

    checkCrossSchemaOrdering(files, findings);
    checkAdditiveOnly(files, findings);
    checkFunctionRemovals(files, findings);
    checkIdempotency(files, findings);
    checkCreateIndexConcurrently(files, findings, hypertablesIn(files));
    checkNoTransactionStatementsAlone(files, findings);
    checkLockSafeDdl(files, findings);
    checkDataChangesSeparate(files, findings);
    checkUuidIntDrift(files, findings);
    checkSentinelParseable(files, findings);
    checkAlertInstancesStateRefs(files, findings);
    return findings;
}

// migration-collection/lib/parser.js looks for a line ending in
// `-----up`/`-----down` (case-insensitive). Anything shorter is silently
// ignored, the parser returns undefined, and pg.query() throws inside
// the deploy container. Catch it at lint time instead.
const SENTINEL_UP_RE = /^.*-{5,}up\s*$/im;
const SENTINEL_DOWN_RE = /^.*-{5,}down\s*$/im;
const SHORT_SEPARATOR_RE = /^-{1,4} (UP|DOWN)\s*$/im;

export function checkSentinelParseable(
    files: Array<{relPath: string; content: string}>,
    findings: Finding[]
): void {
    for (const f of files) {
        if (!SENTINEL_UP_RE.test(f.content)) {
            findings.push({
                severity: 'error',
                file: f.relPath,
                line: 1,
                message:
                    'No parseable UP sentinel — runtime needs a line ending in 5+ dashes then UP.',
                fix: 'Replace with `--------------UP` on its own line.'
            });
        }
        // DOWN sentinel is advisory — missing DOWN = no rollback path
        // but UP still applies. Only missing/short UP crashes boot.
        const shortMatch = f.content.match(SHORT_SEPARATOR_RE);
        if (shortMatch) {
            findings.push({
                severity: 'error',
                file: f.relPath,
                line: f.content.slice(0, shortMatch.index ?? 0).split('\n')
                    .length,
                message: `Short separator "${shortMatch[0]}" — migration-collection only matches 5+ dashes.`,
                fix: `Change to "--------------${shortMatch[1]}".`
            });
        }
    }
}

// Reject any state IN (...) reference against alert_instances whose
// values aren't in the canonical CHECK set (states.ts → 6520 CHECK).
const STMT_SPLIT_RE = /(?:^|;)([^;]+?)(?=;|$)/gms;
const STATE_IN_RE = /\bstate\s+IN\s*\(([^)]*)\)/gi;
const STRING_LITERAL_RE = /'([^']+)'/g;

export function checkAlertInstancesStateRefs(
    files: Array<{relPath: string; content: string}>,
    findings: Finding[]
): void {
    for (const f of files) {
        STMT_SPLIT_RE.lastIndex = 0;
        let stmt: RegExpExecArray | null;
        while ((stmt = STMT_SPLIT_RE.exec(f.content))) {
            const body = stmt[1];
            if (!/alert_instances/i.test(body)) continue;
            if (/CHECK\s*\(\s*state\s+IN/i.test(body)) continue;
            STATE_IN_RE.lastIndex = 0;
            let match: RegExpExecArray | null;
            while ((match = STATE_IN_RE.exec(body))) {
                STRING_LITERAL_RE.lastIndex = 0;
                let lit: RegExpExecArray | null;
                while ((lit = STRING_LITERAL_RE.exec(match[1]))) {
                    if (!ALERT_INSTANCE_STATE_SET.has(lit[1])) {
                        const lineNo = f.content
                            .slice(0, (stmt.index ?? 0) + (match.index ?? 0))
                            .split('\n').length;
                        findings.push({
                            severity: 'error',
                            file: f.relPath,
                            line: lineNo,
                            message: `alert_instances state IN (...) references unknown value '${lit[1]}'.`,
                            fix: `Use one of: ${[...ALERT_INSTANCE_STATE_SET].sort().join(', ')}.`
                        });
                    }
                }
            }
        }
    }
}

// Migration helpers that declare INT-typed params or RETURNS columns
// for IDs the underlying table stores as UUID fail at CREATE FUNCTION
// time (PG 42P13: return type mismatch / operator does not exist:
// uuid = integer). Build (uuid table, uuid column) sets from CREATE
// TABLE definitions, then flag a function only when its body
// references one of those uuid tables AND declares the same column
// name as INT. Keeps the check from false-positiving on co-named
// columns in tables with INT keys (e.g. dashboards.id INT vs
// personas.id UUID).
function checkUuidIntDrift(
    files: Array<{relPath: string; content: string}>,
    findings: Finding[]
): void {
    // uuidTables: tables that have at least one uuid column
    //   key = lowercase table name (schema-stripped) → Set of uuid column names
    const uuidTables = new Map<string, Set<string>>();
    const TABLE_RE =
        /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:(\w+)\.)?(\w+)\s*\(([\s\S]*?)\n\s*\);/gi;
    for (const {content} of files) {
        for (const m of content.matchAll(TABLE_RE)) {
            const table = m[2].toLowerCase();
            const body = m[3];
            const cols = body
                .split(/,(?![^()]*\))/)
                .map((l) => l.trim())
                .filter(Boolean);
            for (const raw of cols) {
                const cm = raw.match(/^([a-z_][\w]*)\s+(uuid)\b/i);
                if (!cm) continue;
                const col = cm[1].toLowerCase();
                if (!uuidTables.has(table)) uuidTables.set(table, new Set());
                uuidTables.get(table)!.add(col);
            }
        }
    }
    if (uuidTables.size === 0) return;

    const FN_RE =
        /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(?:\w+\.)?(\w+)\s*\(([\s\S]*?)\)\s*RETURNS\s+([\s\S]*?)\$\$([\s\S]*?)\$\$/gi;

    for (const {relPath, content} of files) {
        for (const m of content.matchAll(FN_RE)) {
            const fnName = m[1];
            const paramsBlock = m[2];
            const returnsBlock = m[3];
            const body = m[4].toLowerCase();
            const lineNo = content.slice(0, m.index ?? 0).split('\n').length;

            // Which uuid tables does this function actually touch?
            const refs = new Set<string>();
            for (const t of uuidTables.keys()) {
                if (new RegExp(`\\b${t}\\b`).test(body)) refs.add(t);
            }
            if (refs.size === 0) continue;
            const refUuidCols = new Set<string>();
            for (const t of refs) {
                for (const c of uuidTables.get(t)!) refUuidCols.add(c);
            }

            const paramLines = paramsBlock
                .split(/,(?![^()]*\))/)
                .map((l) => l.trim())
                .filter(Boolean);
            for (const raw of paramLines) {
                const pm = raw.match(
                    /^(p_[a-z0-9_]+)\s+(int|integer|bigint)\b/i
                );
                if (!pm) continue;
                const paramName = pm[1].toLowerCase();
                const stripped = paramName.replace(/^p_/, '');
                if (refUuidCols.has(stripped)) {
                    findings.push({
                        severity: 'error',
                        file: relPath,
                        line: lineNo,
                        message: `Function ${fnName}: param ${paramName} declared ${pm[2]} but body touches uuid column ${stripped}; CREATE FUNCTION will fail (42P13) or compare uuid = integer.`,
                        fix: `Change ${paramName} to UUID, or — for the rare INT-keyed case — add \`-- LINT-IGNORE: uuid-int-drift\` near this function.`
                    });
                }
            }

            const tableMatch = /RETURNS\s+TABLE\s*\(([\s\S]*?)\)\s*$/i.exec(
                returnsBlock.trim()
            );
            if (!tableMatch) continue;
            const cols = tableMatch[1]
                .split(/,(?![^()]*\))/)
                .map((l) => l.trim())
                .filter(Boolean);
            for (const raw of cols) {
                const cm = raw.match(
                    /^([a-z_][\w]*)\s+(int|integer|bigint)\b/i
                );
                if (!cm) continue;
                const col = cm[1].toLowerCase();
                if (refUuidCols.has(col)) {
                    findings.push({
                        severity: 'error',
                        file: relPath,
                        line: lineNo,
                        message: `Function ${fnName}: RETURNS column ${col} declared ${cm[2]} but body returns from a table where ${col} is uuid; PG will error with return type mismatch.`,
                        fix: `Change the RETURNS column ${col} to UUID (or TEXT if you cast via ::text in the SELECT).`
                    });
                }
            }
        }
    }
}

function main() {
    const findings = lint();
    if (findings.length === 0) {
        const accepted = HISTORICAL_REMOVAL_EXCEPTIONS.reduce(
            (count, entry) => count + entry.functions.length,
            0
        );
        console.log(
            `Migration lint: clean. ${accepted} reviewed historical removal exceptions.`
        );
        process.exit(0);
    }
    const errors = findings.filter((f) => f.severity === 'error');
    const warns = findings.filter((f) => f.severity === 'warn');
    for (const f of findings) {
        const tag = f.severity === 'error' ? 'ERROR' : 'WARN';
        console.error(`[${tag}] ${f.file}:${f.line} — ${f.message}`);
        console.error(`        fix: ${f.fix}`);
    }
    console.error(`\n${errors.length} error(s), ${warns.length} warning(s).`);
    process.exit(errors.length > 0 ? 1 : 0);
}

// Run main() only as CLI; bare imports (tests) must not auto-execute.
if (typeof require !== 'undefined' && require.main === module) {
    main();
}
