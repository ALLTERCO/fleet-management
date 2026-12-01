import {execFileSync} from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

import ts from 'typescript';

import {FOLDER_SUFFIXES} from '../moduleConventions';
import {CLEAN_CODE_SCOPE, type CleanFinding, listTs} from './common';

/** R5 leaf folders that hold files with a role suffix; the folder table in moduleConventions.ts must list exactly these. */
export const R5_TABLE_FOLDERS: readonly string[] = [
    'controllers',
    'rpc',
    'permissions',
    'dto',
    'services',
    'workers',
    'utils',
    'types',
    'ports',
    'adapters',
    'repositories',
    'public'
];

export function folderTableProblems(
    table: Readonly<Record<string, unknown>>
): string[] {
    const have = Object.keys(table);
    return [
        ...R5_TABLE_FOLDERS.filter((f) => !have.includes(f)).map(
            (f) => `folder table lacks ${f}/`
        ),
        ...have
            .filter((f) => !R5_TABLE_FOLDERS.includes(f))
            .map((f) => `folder table has ${f}/ which R5 does not have`)
    ];
}

/** Whether every module under src/modules is in the clean code scope; the repo-wide checks hold from then on, not before. */
export function everyModuleInScope(root: string): boolean {
    const modules = path.join(root, 'src/modules');
    return fs
        .readdirSync(modules, {withFileTypes: true})
        .filter((e) => e.isDirectory())
        .every((e) => CLEAN_CODE_SCOPE.includes(e.name));
}

/** R9: the folder table in moduleConventions.ts is the R5 layout. */
export function folderTableR5(): CleanFinding[] {
    return folderTableProblems(FOLDER_SUFFIXES).map((text) => ({
        rule: 'folder-table-r5',
        file: 'scripts/lint-architecture/moduleConventions.ts',
        line: 1,
        text
    }));
}

// Built from parts so this file does not match its own check.
const RISE_FLAG = new RegExp(
    `--allow-(${['ri', 'se'].join('')}|${['gr', 'ow'].join('')})`
);

/** Lint scripts that may not offer a way to raise a baseline or counter by themselves. */
export function riseFlagFindings(
    root: string,
    scripts: ReadonlyMap<string, string>
): CleanFinding[] {
    const out: CleanFinding[] = [];
    for (const [file, text] of scripts)
        text.split('\n').forEach((line, i) => {
            if (RISE_FLAG.test(line))
                out.push({
                    rule: 'no-self-granted-rise',
                    file:
                        path.relative(root, file).split(path.sep).join('/') ||
                        file,
                    line: i + 1,
                    text: line.trim()
                });
        });
    return out;
}

export function baselineGrowth(
    file: string,
    before: number,
    now: number
): CleanFinding[] {
    return now > before
        ? [
              {
                  rule: 'no-self-granted-rise',
                  file,
                  line: 1,
                  text: `${before} entries at the merge base, ${now} now; owner approval needed`
              }
          ]
        : [];
}

function entryCount(text: string): number {
    const data: unknown = JSON.parse(text);
    if (Array.isArray(data)) return data.length;
    return data && typeof data === 'object' ? Object.keys(data).length : 0;
}

const GIT_LOCATION_VARS = new Set([
    'GIT_DIR',
    'GIT_WORK_TREE',
    'GIT_INDEX_FILE',
    'GIT_PREFIX',
    'GIT_COMMON_DIR'
]);

function gitText(root: string, args: string[]): string | undefined {
    // Git hooks export these; drop them so git finds the repo from cwd, or a linked worktree reads the wrong prefix.
    const env = Object.fromEntries(
        Object.entries(process.env).filter(([k]) => !GIT_LOCATION_VARS.has(k))
    );
    try {
        return execFileSync('git', args, {
            cwd: root,
            encoding: 'utf8',
            env,
            stdio: ['ignore', 'pipe', 'ignore']
        });
    } catch {
        return undefined;
    }
}

const BASELINE_FILES = ['scripts/lint-ratchet-baseline.json'];

/** R23: no self-granted rises; the script scan waits until every module is in scope, the baseline growth check always runs. */
export function noSelfGrantedRise(
    root: string,
    scanScripts: boolean
): CleanFinding[] {
    const scripts = new Map<string, string>();
    const lintDir = path.join(root, 'scripts/lint-architecture');
    const files = [
        path.join(root, 'scripts/lint-architecture.ts'),
        path.join(root, 'scripts/lint-architecture-baseline.ts'),
        path.join(root, 'scripts/lint-ratchet.ts'),
        ...listTs(lintDir).filter((f) => !f.includes(`${path.sep}cleanCode`))
    ];
    for (const f of files)
        if (fs.existsSync(f)) scripts.set(f, fs.readFileSync(f, 'utf8'));
    const out = scanScripts ? riseFlagFindings(root, scripts) : [];
    // CI checkouts often have only the remote branch.
    const base = ['refactoring-target', 'origin/refactoring-target']
        .map((ref) => gitText(root, ['merge-base', 'HEAD', ref])?.trim())
        .find((sha) => sha);
    if (!base) return out;
    const prefix = gitText(root, ['rev-parse', '--show-prefix'])?.trim() ?? '';
    const baselineDir = path.join(lintDir, 'baseline');
    const tracked = [
        ...BASELINE_FILES,
        ...(fs.existsSync(baselineDir)
            ? fs
                  .readdirSync(baselineDir)
                  .filter((n) => n.endsWith('.json'))
                  .map((n) => `scripts/lint-architecture/baseline/${n}`)
            : [])
    ];
    for (const rel of tracked) {
        const abs = path.join(root, rel);
        if (!fs.existsSync(abs)) continue;
        const old = gitText(root, ['show', `${base}:${prefix}${rel}`]);
        const before = old === undefined ? 0 : entryCount(old);
        out.push(
            ...baselineGrowth(
                rel,
                before,
                entryCount(fs.readFileSync(abs, 'utf8'))
            )
        );
    }
    return out;
}

/** The path aliases R15 imports go through. */
export const R15_ALIASES: readonly string[] = ['@platform/*', '@modules/*'];

export function aliasConfigProblems(
    paths: Readonly<Record<string, unknown>> | undefined
): string[] {
    return R15_ALIASES.filter((a) => !paths || !(a in paths)).map(
        (a) => `tsconfig.json has no ${a} path alias`
    );
}

/** R15: tsconfig.json declares the @platform and @modules aliases. */
export function aliasConfig(root: string): CleanFinding[] {
    const read = ts.readConfigFile(path.join(root, 'tsconfig.json'), (f) =>
        fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : undefined
    );
    const options = (
        read.config as
            | {compilerOptions?: {paths?: Record<string, unknown>}}
            | undefined
    )?.compilerOptions;
    return aliasConfigProblems(options?.paths).map((text) => ({
        rule: 'alias-config',
        file: 'tsconfig.json',
        line: 1,
        text
    }));
}

function jsonOf(file: string): Record<string, unknown> | undefined {
    if (!fs.existsSync(file)) return undefined;
    const read = ts.parseConfigFileTextToJson(
        file,
        fs.readFileSync(file, 'utf8')
    );
    return read.config as Record<string, unknown> | undefined;
}

/** R29: what the repository's .vscode folder must hold; each string is one missing piece. */
export function editorSetupProblems(repoRoot: string): string[] {
    const dir = path.join(repoRoot, '.vscode');
    const out: string[] = [];
    const ext = jsonOf(path.join(dir, 'extensions.json'));
    const recommended = ext?.recommendations;
    if (!Array.isArray(recommended) || !recommended.includes('biomejs.biome'))
        out.push('extensions.json does not recommend biomejs.biome');
    const settings = jsonOf(path.join(dir, 'settings.json'));
    const onSave = settings?.['editor.codeActionsOnSave'] as
        | Record<string, unknown>
        | undefined;
    if (settings?.['editor.defaultFormatter'] !== 'biomejs.biome')
        out.push('settings.json: editor.defaultFormatter is not biomejs.biome');
    if (settings?.['editor.formatOnSave'] !== true)
        out.push('settings.json: editor.formatOnSave is not true');
    for (const action of ['source.organizeImports.biome', 'quickfix.biome'])
        if (!onSave || !(action in onSave))
            out.push(
                `settings.json: editor.codeActionsOnSave has no ${action}`
            );
    const tasks = jsonOf(path.join(dir, 'tasks.json'))?.tasks;
    const runsLint =
        Array.isArray(tasks) &&
        tasks.some((t) => JSON.stringify(t).includes('lint-architecture'));
    if (!runsLint)
        out.push('tasks.json has no task that runs lint-architecture');
    return out;
}

/** R29: the repository ships editor settings so a rule break shows while typing. */
export function editorSetup(root: string): CleanFinding[] {
    return editorSetupProblems(path.resolve(root, '..')).map((text) => ({
        rule: 'editor-setup',
        file: '.vscode',
        line: 1,
        text
    }));
}
