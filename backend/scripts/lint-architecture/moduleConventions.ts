// Structural checks for enrolled modules.
// Each finding names its rule; lint-architecture.ts runs them and fails on any.

import * as fs from 'node:fs';
import * as path from 'node:path';

import ts from 'typescript';

import {CLEAN_CODE_SCOPE} from './cleanCode/common';
import {
    BASELINE_COMMAND,
    FUNCTION_GROWTH_TOLERANCE,
    keyIdentity
} from './conventionBaseline';

/** Every rule id the checker emits. */
export const RULE_IDS = [
    'module-root-files',
    'module-folder-kind',
    'module-folder-suffix',
    'module-name-prefix',
    'test-fake-placement',
    'test-support-placement',
    'test-integration-suffix',
    'test-mirrors-source',
    'file-size',
    'function-size',
    'utils-purity',
    'rpc-error-outside-controllers',
    'no-validate-in-controllers',
    'no-hash-members',
    'new-only-in-module',
    'no-message-matching',
    'controller-public-without-expose',
    'implements-contract',
    'module-readme',
    'app-through-wiring',
    'adapter-shape',
    'shared-imports-modules',
    'module-decorator-location',
    'module-outside-modules',
    'size-allowlist-stale',
    'size-allowlist-reason',
    'known-finding-stale',
    'component-only-for-devices',
    'controller-name',
    'injectable-required',
    'no-type-import-for-injection',
    'static-module',
    'no-module-singleton',
    'class-for-state'
] as const;

export type RuleId = (typeof RULE_IDS)[number];

export interface ConventionFinding {
    rule: RuleId;
    file: string;
    line: number;
    text: string;
}

/** What a utils import reaches that utils may not: fs, redis, config or services. */
export function utilsImpurity(spec: string): string | undefined {
    if (/^(node:)?fs(\/promises)?$/.test(spec)) return 'fs';
    if (/\/redis\//.test(spec)) return 'redis';
    if (/\/config(\/|$)/.test(spec)) return 'config';
    if (/\/services\//.test(spec)) return 'services';
    return undefined;
}

/**
 * The known-list key of a finding. file-size is keyed by file, utils-purity
 * by file and kind and app-through-wiring by the imported path from the
 * backend folder, so an import rewrite or re-sort by a move keeps the key;
 * every path in a key follows its file when it moves.
 */
export function knownKey(f: {
    rule: string;
    file: string;
    text: string;
}): string {
    if (f.rule === 'file-size') return `${f.rule}|${f.file}`;
    if (f.rule === 'app-through-wiring' && f.text.startsWith('.'))
        return `${f.rule}|${f.file}|${path.posix.join(path.posix.dirname(f.file), f.text)}`;
    if (f.rule === 'utils-purity')
        return `${f.rule}|${f.file}|${utilsImpurity(f.text) ?? f.text}`;
    return `${f.rule}|${f.file}|${f.text}`;
}

/**
 * Drops baselined findings (key -> module) and reports baseline entries that
 * no longer occur. A function-size entry is a ceiling: the function may be
 * shorter, or longer by at most FUNCTION_GROWTH_TOLERANCE lines.
 */
export function applyKnownFindings<
    F extends {rule: string; file: string; text: string}
>(
    findings: readonly F[],
    known: Readonly<Record<string, string>>
): (F | ConventionFinding)[] {
    const ceilings = new Map<string, number>();
    for (const key of Object.keys(known)) {
        const {identity, lines = 0} = keyIdentity(key);
        ceilings.set(identity, Math.max(ceilings.get(identity) ?? 0, lines));
    }
    const seen = new Set<string>();
    const open = findings.filter((f) => {
        const {identity, lines} = keyIdentity(knownKey(f));
        seen.add(identity);
        const ceiling = ceilings.get(identity);
        if (ceiling === undefined) return true;
        return (
            lines !== undefined && lines > ceiling + FUNCTION_GROWTH_TOLERANCE
        );
    });
    const stale = Object.keys(known)
        .filter((key) => !seen.has(keyIdentity(key).identity))
        .map(
            (key): ConventionFinding => ({
                rule: 'known-finding-stale',
                file: key.split('|')[1] ?? key,
                line: 1,
                text: `${key} no longer occurs; prune the ${known[key]} baseline: ${BASELINE_COMMAND}`
            })
        );
    return [...open, ...stale];
}

/** Folder of a module -> the suffixes its files may carry. */
export const FOLDER_SUFFIXES: Record<string, readonly string[]> = {
    controllers: ['.controller.ts'],
    services: ['.service.ts', '.slot.ts'],
    permissions: ['.permission.ts'],
    utils: ['.util.ts'],
    // `.error.ts`: one typed error class (R18), named after the file.
    types: [
        '.types.ts',
        '.interfaces.ts',
        '.ports.ts',
        '.tokens.ts',
        '.error.ts'
    ],
    // The module's door for other modules (TARGET.md 6.4): facade, types, events and narrow access files.
    public: [
        '.facade.ts',
        '.types.ts',
        '.events.ts',
        '.ports.ts',
        '.port.ts',
        '.access.ts',
        '.bridge.ts',
        '.lifecycle.ts',
        '.module.ts',
        '.provenance.ts',
        '.redaction.ts',
        '.testing.ts'
    ],
    workers: ['.worker.ts', '.scheduler.ts']
};

/**
 * The R5 folders an RPC controller and the names it uses move into, before the
 * module is under the 6.11 rules: a file there is held to its suffix, and a
 * file of any other suffix is still a `module-folder-kind` finding.
 */
const R5_KIND_SUFFIXES: Readonly<Record<string, readonly string[]>> = {
    rpc: ['.rpc.ts'],
    dto: ['.dto.ts']
};

/** The layers a moved module puts above its kind folders. */
const R5_LAYERS: ReadonlySet<string> = new Set([
    'api',
    'application',
    'adapters'
]);

/**
 * A file's folders inside its module, as the folder rules read them. A module
 * that has the R5 layout but is not under the 6.11 rules yet keeps these rules,
 * read through its layer: `application/services/x.ts` is a `services` file.
 */
export function kindParts(baseName: string, relInModule: string): string[] {
    const parts = relInModule.split(path.sep);
    return parts.length > 2 &&
        R5_LAYERS.has(parts[0]) &&
        !CLEAN_CODE_SCOPE.includes(baseName)
        ? parts.slice(1)
        : parts;
}

/**
 * A file's kind folder through the R5 layer, for every module, in scope or not:
 * `application/utils/x.ts` is a `utils` file. The frame checks read this; only
 * the old folder table (`kindParts`) skips the modules in `CLEAN_CODE_SCOPE`.
 */
export function layerFolder(relInModule: string): string {
    const parts = relInModule.split(path.sep);
    return parts.length > 2 && R5_LAYERS.has(parts[0]) ? parts[1] : parts[0];
}

/** Kind segments (`service`, `fake`, ...) that a spec variant may never be. */
const KIND_SEGMENTS: ReadonlySet<string> = new Set([
    ...Object.values(FOLDER_SUFFIXES)
        .flat()
        .map((s) => s.slice(1, -'.ts'.length)),
    'module',
    'providers',
    'fake',
    'support',
    'integration',
    'spec',
    'test'
]);

const MAX_FILE_LINES = 300;
const MAX_FUNCTION_LINES = 50;

/**
 * Files and functions allowed over the size limits, each with a lasting
 * reason. Keys are `path` or `path:function`; the list only shrinks.
 */
export const SIZE_ALLOWLIST: Readonly<Record<string, string>> = {
    'src/modules/firmware/api/rpc/firmware.rpc.ts':
        'one RPC namespace is one controller (decision 4); each of its 25 methods is a decorator block'
};

function camel(name: string): string {
    return name.replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase());
}

function listFiles(dir: string, out: string[] = []): string[] {
    if (!fs.existsSync(dir)) return out;
    // sorted, so findings come out in the same order on every file system.
    const entries = fs
        .readdirSync(dir, {withFileTypes: true})
        .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) listFiles(p, out);
        else out.push(p);
    }
    return out;
}

function parse(file: string): ts.SourceFile {
    return ts.createSourceFile(
        file,
        fs.readFileSync(file, 'utf8'),
        ts.ScriptTarget.Latest,
        true
    );
}

function lineOf(sf: ts.SourceFile, node: ts.Node): number {
    return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

function visit(node: ts.Node, fn: (n: ts.Node) => void): void {
    fn(node);
    ts.forEachChild(node, (child) => visit(child, fn));
}

function imports(sf: ts.SourceFile): {spec: string; line: number}[] {
    const out: {spec: string; line: number}[] = [];
    for (const st of sf.statements) {
        if (
            (ts.isImportDeclaration(st) || ts.isExportDeclaration(st)) &&
            st.moduleSpecifier &&
            ts.isStringLiteral(st.moduleSpecifier)
        ) {
            out.push({spec: st.moduleSpecifier.text, line: lineOf(sf, st)});
        }
    }
    return out;
}

function resolves(fromFile: string, spec: string, target: string): boolean {
    if (!spec.startsWith('.')) return false;
    const abs = path.resolve(path.dirname(fromFile), spec);
    return abs === target || abs.startsWith(`${target}${path.sep}`);
}

function functionName(node: ts.Node, sf: ts.SourceFile): string {
    if (ts.isConstructorDeclaration(node)) return 'constructor';
    const named = node as {name?: ts.Node};
    if (named.name) return named.name.getText(sf);
    if (
        (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) &&
        ts.isVariableDeclaration(node.parent)
    )
        return node.parent.name.getText(sf);
    return '<anonymous>';
}

/** Methods a string comparison or search runs through. */
const SEARCH_METHODS = new Set([
    'includes',
    'startsWith',
    'endsWith',
    'indexOf',
    'lastIndexOf',
    'match',
    'matchAll',
    'search',
    'localeCompare'
]);
/** Regex methods that take the searched text as their argument. */
const REGEX_METHODS = new Set(['test', 'exec']);
const EQUALITY = new Set([
    ts.SyntaxKind.EqualsEqualsEqualsToken,
    ts.SyntaxKind.EqualsEqualsToken,
    ts.SyntaxKind.ExclamationEqualsEqualsToken,
    ts.SyntaxKind.ExclamationEqualsToken
]);

function unwrap(expr: ts.Expression): ts.Expression {
    let e = expr;
    while (
        ts.isParenthesizedExpression(e) ||
        ts.isAsExpression(e) ||
        ts.isNonNullExpression(e) ||
        ts.isTypeAssertionExpression(e)
    )
        e = e.expression;
    return e;
}

/** True when the value comes from an error message: `.message`, errorMessageOf(), or a name holding one. */
function fromMessage(expr: ts.Expression, tainted: Set<string>): boolean {
    const e = unwrap(expr);
    if (ts.isPropertyAccessExpression(e) && e.name.text === 'message')
        return true;
    if (
        ts.isElementAccessExpression(e) &&
        ts.isStringLiteralLike(e.argumentExpression) &&
        e.argumentExpression.text === 'message'
    )
        return true;
    if (ts.isIdentifier(e)) return tainted.has(e.text);
    if (ts.isCallExpression(e)) {
        const callee = unwrap(e.expression);
        if (ts.isIdentifier(callee))
            return (
                callee.text === 'errorMessageOf' ||
                (callee.text === 'String' &&
                    e.arguments.length > 0 &&
                    fromMessage(e.arguments[0], tainted))
            );
        // x.toLowerCase(), x.trim(), x.slice(...): still the message text.
        if (ts.isPropertyAccessExpression(callee))
            return fromMessage(callee.expression, tainted);
        return false;
    }
    if (ts.isBinaryExpression(e))
        return (
            [
                ts.SyntaxKind.QuestionQuestionToken,
                ts.SyntaxKind.BarBarToken,
                ts.SyntaxKind.AmpersandAmpersandToken,
                ts.SyntaxKind.PlusToken
            ].includes(e.operatorToken.kind) &&
            (fromMessage(e.left, tainted) || fromMessage(e.right, tainted))
        );
    if (ts.isConditionalExpression(e))
        return (
            fromMessage(e.whenTrue, tainted) ||
            fromMessage(e.whenFalse, tainted)
        );
    if (ts.isTemplateExpression(e))
        return e.templateSpans.some((span) =>
            fromMessage(span.expression, tainted)
        );
    return false;
}

/** Names assigned a message value anywhere in the file, to a fixed point. */
function messageNames(sf: ts.SourceFile): Set<string> {
    const tainted = new Set<string>();
    let grew = true;
    while (grew) {
        grew = false;
        visit(sf, (node) => {
            let name: string | undefined;
            let value: ts.Expression | undefined;
            if (
                ts.isVariableDeclaration(node) &&
                ts.isIdentifier(node.name) &&
                node.initializer
            ) {
                name = node.name.text;
                value = node.initializer;
            } else if (
                ts.isBinaryExpression(node) &&
                node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
                ts.isIdentifier(node.left)
            ) {
                name = node.left.text;
                value = node.right;
            }
            // const {message} = error; const {message: m} = error.
            if (ts.isBindingElement(node) && ts.isIdentifier(node.name)) {
                const key = node.propertyName ?? node.name;
                if (
                    ts.isIdentifier(key) &&
                    key.text === 'message' &&
                    !tainted.has(node.name.text)
                ) {
                    tainted.add(node.name.text);
                    grew = true;
                }
            }
            if (
                name &&
                value &&
                !tainted.has(name) &&
                fromMessage(value, tainted)
            ) {
                tainted.add(name);
                grew = true;
            }
        });
    }
    return tainted;
}

/** Comparisons and text searches on error-message values. */
export function messageMatches(
    sf: ts.SourceFile
): {line: number; text: string}[] {
    const tainted = messageNames(sf);
    const hits: {line: number; text: string}[] = [];
    visit(sf, (node) => {
        let hit = false;
        if (ts.isCallExpression(node)) {
            const callee = unwrap(node.expression);
            if (ts.isPropertyAccessExpression(callee)) {
                const method = callee.name.text;
                hit =
                    (SEARCH_METHODS.has(method) &&
                        fromMessage(callee.expression, tainted)) ||
                    (REGEX_METHODS.has(method) &&
                        node.arguments.some((a) => fromMessage(a, tainted)));
            }
        } else if (ts.isBinaryExpression(node)) {
            hit =
                EQUALITY.has(node.operatorToken.kind) &&
                (fromMessage(node.left, tainted) ||
                    fromMessage(node.right, tainted));
        } else if (ts.isSwitchStatement(node)) {
            hit = fromMessage(node.expression, tainted);
        }
        if (hit)
            hits.push({
                line: lineOf(sf, node),
                text: node.getText(sf).split('\n')[0]
            });
    });
    return hits;
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
    return (
        ts.canHaveModifiers(node) &&
        (ts.getModifiers(node) ?? []).some((m) => m.kind === kind)
    );
}

/** Public methods of controller classes that are neither RPC methods nor base-class overrides. */
export function unexposedControllerMethods(
    sf: ts.SourceFile
): {line: number; text: string}[] {
    const hits: {line: number; text: string}[] = [];
    for (const st of sf.statements) {
        if (!ts.isClassDeclaration(st)) continue;
        for (const member of st.members) {
            const isMethod =
                ts.isMethodDeclaration(member) ||
                ts.isGetAccessorDeclaration(member) ||
                ts.isSetAccessorDeclaration(member) ||
                (ts.isPropertyDeclaration(member) &&
                    member.initializer !== undefined &&
                    (ts.isArrowFunction(member.initializer) ||
                        ts.isFunctionExpression(member.initializer)));
            if (!isMethod || !member.name) continue;
            if (
                hasModifier(member, ts.SyntaxKind.PrivateKeyword) ||
                hasModifier(member, ts.SyntaxKind.ProtectedKeyword) ||
                hasModifier(member, ts.SyntaxKind.OverrideKeyword) ||
                ts.isPrivateIdentifier(member.name)
            )
                continue;
            const exposed = (ts.getDecorators(member) ?? []).some((d) =>
                /^(Component\.Expose|RpcMethod)\b/.test(
                    d.expression.getText(sf)
                )
            );
            if (!exposed)
                hits.push({
                    line: lineOf(sf, member),
                    text: member.name.getText(sf)
                });
        }
    }
    return hits;
}

/** Allowlist reasons that defer the work instead of giving a lasting reason. */
export function deferredSizeReasons(
    allowlist: Readonly<Record<string, string>> = SIZE_ALLOWLIST
): ConventionFinding[] {
    return Object.entries(allowlist)
        .filter(([, reason]) => /\b(pending|later|todo)\b/i.test(reason))
        .map(([key, reason]) => ({
            rule: 'size-allowlist-reason',
            file: key.split(':')[0],
            line: 1,
            text: `${key}: "${reason}" defers work; split it or record it as an open issue`
        }));
}

/** The README sections every module keeps, in this order (decision 22). */
export const MODULE_README_HEADINGS: readonly string[] = [
    'Purpose',
    'Entry file',
    'Needs',
    'Background work',
    'Tests',
    'Links'
];

/** Required `## ` headings that are missing or out of order in a README. */
export function readmeHeadingProblems(text: string): string[] {
    const found = text
        .split('\n')
        .filter((l) => l.startsWith('## '))
        .map((l) => l.slice(3).trim())
        .filter((h) => MODULE_README_HEADINGS.includes(h));
    const missing = MODULE_README_HEADINGS.filter((h) => !found.includes(h));
    if (missing.length > 0) return missing.map((h) => `missing ## ${h}`);
    const inOrder = found.every((h, i) => h === MODULE_README_HEADINGS[i]);
    return inOrder ? [] : [`headings out of order: ${found.join(', ')}`];
}

/** The files a module keeps at its root: the entry file, its Nest providers and the README. */
export function isModuleRootFile(moduleName: string, base: string): boolean {
    return [
        `${moduleName}.module.ts`,
        `${moduleName}.providers.ts`,
        'README.md'
    ].includes(base);
}

/** Enrollment is the `<m>.module.ts` file itself, so no list can drift from the tree. */
export function enrolledModules(root: string): string[] {
    const modulesDir = path.join(root, 'src/modules');
    const found: string[] = [];
    const walk = (dir: string): void => {
        for (const e of fs.readdirSync(dir, {withFileTypes: true})) {
            if (!e.isDirectory()) continue;
            const sub = path.join(dir, e.name);
            const entry = path.join(sub, `${e.name}.module.ts`);
            if (fs.existsSync(entry) && fs.statSync(entry).isFile())
                found.push(
                    path.relative(modulesDir, sub).split(path.sep).join('/')
                );
            walk(sub);
        }
    };
    walk(modulesDir);
    return found.sort();
}

/** The platform areas: each is a folder `src/platform/<area>/`. */
export const PLATFORM_AREAS: readonly string[] = [
    'config',
    'database',
    'observability',
    'redis',
    'rpc',
    'shared',
    'web'
];

/** The one Nest module that is not checked as a module: the shared module. */
export const SHARED_MODULE = 'src/platform/shared/shared.module.ts';

/** A business module's small second Nest module, kept in its public/ door so other modules import it without the full module (audit's facade module). */
export const EXTRA_DOOR_MODULES: readonly string[] = [
    'src/modules/audit/public/auditFacade.module.ts'
];

/** A Nest module whose `<name>.module.ts` sits at the root of a platform area. */
export interface PlatformModule {
    area: string;
    name: string;
}

/** Platform modules; enrollment is the module file, as for business modules. */
export function enrolledPlatformModules(root: string): PlatformModule[] {
    const found: PlatformModule[] = [];
    for (const area of PLATFORM_AREAS) {
        const dir = path.join(root, 'src/platform', area);
        if (!fs.existsSync(dir)) continue;
        for (const e of fs.readdirSync(dir, {withFileTypes: true})) {
            if (!e.isFile() || !e.name.endsWith('.module.ts')) continue;
            if (`src/platform/${area}/${e.name}` === SHARED_MODULE) continue;
            found.push({area, name: e.name.slice(0, -'.module.ts'.length)});
        }
    }
    return found.sort((a, b) =>
        `${a.area}/${a.name}`.localeCompare(`${b.area}/${b.name}`)
    );
}

/** Enrolled modules with no known finding left, which the strict biome override must cover. */
export function modulesRequiringStrictBiome(
    enrolled: readonly string[],
    known: Readonly<Record<string, string>>
): string[] {
    const keys = Object.keys(known).map((key) => {
        const [, file = '', ...text] = key.split('|');
        return {file, text: text.join('|')};
    });
    return enrolled.filter((m) => {
        const inText = new RegExp(`modules/${escapeRegExp(m)}(/|$)`);
        return !keys.some(
            (k) =>
                k.file.startsWith(`src/modules/${m}/`) ||
                (isEntryFile(k.file) && inText.test(k.text))
        );
    });
}

/** The entry point and the boot providers that took over the old entry file's work. */
export function isEntryFile(file: string): boolean {
    return (
        file === 'src/main.ts' ||
        (path.posix.dirname(file) === 'src/app/boot' && file.endsWith('.ts'))
    );
}

function entryFiles(root: string): string[] {
    const bootDir = path.join(root, 'src/app/boot');
    const boot = fs.existsSync(bootDir)
        ? fs
              .readdirSync(bootDir)
              .filter((f) => f.endsWith('.ts'))
              .sort()
              .map((f) => path.join(bootDir, f))
        : [];
    return [path.join(root, 'src/main.ts'), ...boot].filter((f) =>
        fs.existsSync(f)
    );
}

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Where a module's files are, relative to the backend folder. */
export interface ModulePlace {
    /** The folder holding `<name>.module.ts`. */
    dir: string;
    /** The old src/modules folder, checked as part of the module while a move into the platform is half done. */
    leftover?: string;
    /** The entry folder is a platform area, whose loose root files are platform files. */
    area?: boolean;
}

/** Checks one enrolled module; `root` is the backend folder. */
export function checkModule(
    root: string,
    moduleName: string,
    place: ModulePlace = {dir: path.join('src/modules', moduleName)}
): ConventionFinding[] {
    const findings: ConventionFinding[] = [];
    const entryDir = path.join(root, place.dir);
    const leftover = place.leftover && path.join(root, place.leftover);
    const dirs = [
        entryDir,
        ...(leftover && fs.existsSync(leftover) ? [leftover] : [])
    ];
    const inTest = (dir: string, f: string): boolean =>
        f.startsWith(`${path.join(dir, 'test')}${path.sep}`);
    const dirOf = (f: string): string =>
        dirs.find((d) => f.startsWith(`${d}${path.sep}`)) ?? entryDir;
    const rel = (f: string): string => path.relative(root, f);
    // A nested module (device/alpha) names its files after its own folder.
    const baseName = path.basename(moduleName);
    const prefix = camel(baseName);
    const add = (
        rule: RuleId,
        file: string,
        line: number,
        text: string
    ): void => {
        findings.push({rule, file: rel(file), line, text});
    };
    // A loose file at a platform area root is platform code, not part of the area's module.
    const areaFile = (f: string): boolean =>
        place.area === true &&
        path.dirname(f) === entryDir &&
        !isModuleRootFile(baseName, path.basename(f));
    const sources = dirs.flatMap((d) =>
        listFiles(d).filter(
            (f) => f.endsWith('.ts') && !inTest(d, f) && !areaFile(f)
        )
    );

    for (const moduleDir of dirs) {
        checkLayout(moduleDir, place.area === true && moduleDir === entryDir);
    }

    function checkLayout(moduleDir: string, areaRoot: boolean): void {
        const testDir = path.join(moduleDir, 'test');
        // A module under the 6.11 rules has the R5 layout; its `module-layout` rule replaces this folder table.
        if (CLEAN_CODE_SCOPE.includes(baseName)) return;
        // folder = suffix, module-name prefix, only the entry and provider files at the root.
        for (const file of listFiles(moduleDir).filter(
            (f) => !inTest(moduleDir, f)
        )) {
            const relInModule = path.relative(moduleDir, file);
            const parts = kindParts(baseName, relInModule);
            const base = path.basename(file);
            if (parts.length === 1) {
                if (!areaRoot && !isModuleRootFile(baseName, base))
                    add('module-root-files', file, 1, base);
                continue;
            }
            // Only api/rpc and api/dto, the places TARGET.md 6.11 gives them.
            const r5 =
                parts.length === 2 && relInModule.startsWith(`api${path.sep}`)
                    ? R5_KIND_SUFFIXES[parts[0]]
                    : undefined;
            const suffixes = FOLDER_SUFFIXES[parts[0]];
            if (!suffixes) {
                if (!r5?.some((suffix) => base.endsWith(suffix))) {
                    add('module-folder-kind', file, 1, parts[0]);
                    continue;
                }
            } else if (!suffixes.some((s) => base.endsWith(s)))
                add('module-folder-suffix', file, 1, base);
            // TARGET.md 6.4 names slots by topic only: services/ports/<topic>.slot.ts.
            const isSlot =
                parts.length === 3 &&
                parts[0] === 'services' &&
                parts[1] === 'ports' &&
                base.endsWith('.slot.ts');
            if (!base.startsWith(prefix) && !isSlot)
                add('module-name-prefix', file, 1, base);
        }

        // tests mirror the source files; fakes and support helpers in their folders.
        for (const file of listFiles(testDir)) {
            const relInTest = path.relative(testDir, file);
            const top = relInTest.split(path.sep)[0];
            const base = path.basename(file);
            if (base.endsWith('.fake.ts') !== (top === 'fakes'))
                add('test-fake-placement', file, 1, base);
            if (base.endsWith('.support.ts') !== (top === 'support'))
                add('test-support-placement', file, 1, base);
            if (top === 'integration') {
                if (!base.endsWith('.integration.spec.ts'))
                    add('test-integration-suffix', file, 1, base);
                continue;
            }
            if (!base.endsWith('.spec.ts')) continue;
            const source = relInTest.replace(/\.spec\.ts$/, '.ts');
            // <source>.<variant>.spec.ts (oss, saas, durable) tests <source>.ts in the same folder.
            const variant = /\.([a-z][a-zA-Z0-9]*)\.ts$/.exec(source);
            const variantSource =
                variant && !KIND_SEGMENTS.has(variant[1])
                    ? source.slice(0, variant.index) + '.ts'
                    : undefined;
            // A half-moved module's source may still sit in its other folder.
            const mirrored = (name: string): boolean =>
                dirs.some((d) => fs.existsSync(path.join(d, name)));
            if (
                !mirrored(source) &&
                !(variantSource && mirrored(variantSource))
            )
                // Same text as before variants so known finding keys stay stable.
                add(
                    'test-mirrors-source',
                    file,
                    1,
                    relInTest
                        .replace(/\.(oss|saas)\.spec\.ts$/, '.ts')
                        .replace(/\.spec\.ts$/, '.ts')
                );
        }
    }

    // The module's own classes, by folder, for the new-only-in-module rule.
    const ownClasses = new Set<string>();
    for (const file of sources) {
        const folder = layerFolder(path.relative(dirOf(file), file));
        if (!['services', 'controllers', 'workers'].includes(folder)) continue;
        for (const st of parse(file).statements)
            if (ts.isClassDeclaration(st) && st.name)
                ownClasses.add(st.name.text);
    }

    const entryFile = path.join(entryDir, `${baseName}.module.ts`);
    const extendsRpcBase = rpcBaseHeritage(root);
    if (fs.existsSync(entryFile))
        for (const hit of staticModuleHits(parse(entryFile)))
            add(hit.rule, entryFile, hit.line, hit.text);
    for (const file of sources) {
        const sf = parse(file);
        const moduleDir = dirOf(file);
        const folder = layerFolder(path.relative(moduleDir, file));
        const lines = sf.text.split('\n').length;
        const fileKey = rel(file);

        // file and function size, with reasons for exceptions.
        if (lines > MAX_FILE_LINES && !SIZE_ALLOWLIST[fileKey])
            add('file-size', file, 1, `${lines} lines`);

        for (const {spec, line} of imports(sf)) {
            // utils stay pure.
            if (folder === 'utils' && utilsImpurity(spec))
                add('utils-purity', file, line, spec);
            // only controllers speak RPC errors.
            if (/\/rpc\/RpcError$/.test(spec) && folder !== 'controllers')
                add('rpc-error-outside-controllers', file, line, spec);
            // controllers name a DTO in Expose; the base class validates.
            if (
                /\/rpc\/validateOrThrow$/.test(spec) &&
                folder === 'controllers'
            )
                add('no-validate-in-controllers', file, line, spec);
        }

        const bindings = importBindings(sf);
        visit(sf, (node) => {
            // TypeScript modifiers, never # members.
            if (ts.isPrivateIdentifier(node))
                add('no-hash-members', file, lineOf(sf, node), node.text);
            // only the module file or a same-module injectable factory builds the module's classes.
            if (
                ts.isNewExpression(node) &&
                ts.isIdentifier(node.expression) &&
                ownClasses.has(node.expression.text) &&
                file !== entryFile &&
                !insideInjectableFactory(node, bindings)
            )
                add(
                    'new-only-in-module',
                    file,
                    lineOf(sf, node),
                    node.expression.text
                );
            if (
                (ts.isFunctionDeclaration(node) ||
                    ts.isMethodDeclaration(node) ||
                    ts.isConstructorDeclaration(node) ||
                    ts.isArrowFunction(node) ||
                    ts.isFunctionExpression(node)) &&
                node.body
            ) {
                const start = lineOf(sf, node);
                const end = sf.getLineAndCharacterOfPosition(node.end).line + 1;
                const key = `${fileKey}:${functionName(node, sf)}`;
                if (
                    end - start + 1 > MAX_FUNCTION_LINES &&
                    !SIZE_ALLOWLIST[key]
                )
                    add(
                        'function-size',
                        file,
                        start,
                        `${key} ${end - start + 1} lines`
                    );
            }
        });

        // decide by code, never by message text.
        for (const hit of messageMatches(sf))
            add('no-message-matching', file, hit.line, hit.text);

        // every public controller method is an RPC method.
        if (folder === 'controllers')
            for (const hit of unexposedControllerMethods(sf))
                add(
                    'controller-public-without-expose',
                    file,
                    hit.line,
                    hit.text
                );

        // classes other classes depend on name their contract. A module under
        // the 6.11 rules is held to those rules instead (contracts only where
        // two implementations exist), so it is not asked for one per class.
        if (
            (folder === 'services' || folder === 'workers') &&
            !CLEAN_CODE_SCOPE.includes(baseName)
        ) {
            for (const st of sf.statements) {
                if (
                    ts.isClassDeclaration(st) &&
                    st.name &&
                    st.modifiers?.some(
                        (m) => m.kind === ts.SyntaxKind.ExportKeyword
                    ) &&
                    !st.heritageClauses?.some(
                        (h) => h.token === ts.SyntaxKind.ImplementsKeyword
                    )
                )
                    add(
                        'implements-contract',
                        file,
                        lineOf(sf, st),
                        st.name.text
                    );
            }
        }

        // the Nest frame: controllers, injectables, a static module, state in classes.
        for (const hit of frameHits(
            file,
            sf,
            folder,
            extendsRpcBase,
            file === path.join(moduleDir, `${baseName}.providers.ts`) ||
                file === entryFile
        ))
            add(hit.rule, file, hit.line, hit.text);
    }

    // every class the module's providers list builds is a Nest injectable.
    if (fs.existsSync(entryFile))
        for (const hit of undecoratedProviders(dirs, entryFile))
            add(FRAME_RULES.injectableRequired, hit.file, hit.line, hit.text);

    // the README keeps the six sections of decision 22.
    const readmes = dirs.map((d) => path.join(d, 'README.md'));
    const readme = readmes.find((f) => fs.existsSync(f)) ?? readmes[0];
    if (!fs.existsSync(readme)) add('module-readme', readme, 1, 'no README.md');
    else
        for (const problem of readmeHeadingProblems(
            fs.readFileSync(readme, 'utf8')
        ))
            add('module-readme', readme, 1, problem);

    // The entry point and its boot providers reach an enrolled module only through its wiring file.
    for (const appFile of entryFiles(root)) {
        const sf = parse(appFile);
        for (const {spec, line} of imports(sf))
            if (
                dirs.some((d) => resolves(appFile, spec, d)) &&
                !areaFile(
                    path
                        .resolve(path.dirname(appFile), spec)
                        .replace(/(\.[cm]?[jt]s)?$/, '.ts')
                )
            )
                add('app-through-wiring', appFile, line, spec);
    }
    return findings;
}

/** Checks that apply to the whole tree, not one module. */
export function checkTree(root: string): ConventionFinding[] {
    const findings: ConventionFinding[] = [];
    const rel = (f: string): string => path.relative(root, f);

    // one adapter class per file, filling a named port.
    for (const file of listFiles(path.join(root, 'src/app/adapters'))) {
        const sf = parse(file);
        const classes = sf.statements.filter(ts.isClassDeclaration);
        const ok =
            file.endsWith('.adapter.ts') &&
            classes.length === 1 &&
            classes[0].heritageClauses?.some(
                (h) => h.token === ts.SyntaxKind.ImplementsKeyword
            );
        if (!ok)
            findings.push({
                rule: 'adapter-shape',
                file: rel(file),
                line: 1,
                text: path.basename(file)
            });
    }

    // shared never imports modules.
    const modulesDir = path.join(root, 'src/modules');
    for (const file of listFiles(path.join(root, 'src/shared'))) {
        if (!file.endsWith('.ts')) continue;
        const sf = parse(file);
        for (const {spec, line} of imports(sf))
            if (resolves(file, spec, modulesDir))
                findings.push({
                    rule: 'shared-imports-modules',
                    file: rel(file),
                    line,
                    text: spec
                });
    }
    return findings;
}

const NEST_COMMON = '@nestjs/common';

function isNestCommon(node: ts.Node | undefined): boolean {
    return (
        node !== undefined &&
        ts.isStringLiteral(node) &&
        (node.text === NEST_COMMON || node.text.startsWith(`${NEST_COMMON}/`))
    );
}

function isDecoratorCall(expr: ts.Node): boolean {
    const call = expr.parent;
    return (
        ts.isCallExpression(call) &&
        call.expression === expr &&
        ts.isDecorator(call.parent)
    );
}

/** True when the file reaches Nest's `Module` other than as a direct `@Module(...)`, or at all when `asDecorator` is false. */
function leaksNestModule(sf: ts.SourceFile, asDecorator: boolean): boolean {
    const names = new Set<string>();
    const spaces = new Set<string>();
    let leak = false;
    for (const st of sf.statements) {
        if (ts.isImportDeclaration(st) && isNestCommon(st.moduleSpecifier)) {
            const clause = st.importClause;
            if (clause?.name) spaces.add(clause.name.text);
            const bindings = clause?.namedBindings;
            if (bindings && ts.isNamespaceImport(bindings))
                spaces.add(bindings.name.text);
            if (bindings && ts.isNamedImports(bindings))
                for (const el of bindings.elements)
                    if ((el.propertyName ?? el.name).text === 'Module')
                        names.add(el.name.text);
        }
        if (
            ts.isImportEqualsDeclaration(st) &&
            ts.isExternalModuleReference(st.moduleReference) &&
            isNestCommon(st.moduleReference.expression)
        )
            spaces.add(st.name.text);
        if (ts.isExportDeclaration(st) && isNestCommon(st.moduleSpecifier)) {
            const clause = st.exportClause;
            if (
                !clause ||
                ts.isNamespaceExport(clause) ||
                clause.elements.some(
                    (el) => (el.propertyName ?? el.name).text === 'Module'
                )
            )
                leak = true;
        }
    }
    if (!asDecorator && names.size > 0) return true;
    visit(sf, (node) => {
        if (
            ts.isCallExpression(node) &&
            (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
                (ts.isIdentifier(node.expression) &&
                    node.expression.text === 'require')) &&
            isNestCommon(node.arguments[0])
        )
            leak = true;
        if (!ts.isIdentifier(node)) return;
        const parent = node.parent;
        if (
            ts.isImportSpecifier(parent) ||
            ts.isImportClause(parent) ||
            ts.isNamespaceImport(parent) ||
            ts.isImportEqualsDeclaration(parent) ||
            (ts.isPropertyAccessExpression(parent) && parent.name === node)
        )
            return;
        if (names.has(node.text) && !(asDecorator && isDecoratorCall(node)))
            leak = true;
        if (!spaces.has(node.text)) return;
        if (!ts.isPropertyAccessExpression(parent)) leak = true;
        else if (
            parent.name.text === 'Module' &&
            !(asDecorator && isDecoratorCall(parent))
        )
            leak = true;
    });
    return leak;
}

/** `@Module` and `*.module.ts` live only in enrolled module files, src/app and the shared module. */
export function checkModuleFiles(
    root: string,
    moduleFolders: readonly string[],
    platformModules: readonly PlatformModule[] = []
): ConventionFinding[] {
    const findings: ConventionFinding[] = [];
    const sharedModule = SHARED_MODULE;
    const moduleFiles = new Set([
        ...moduleFolders.map(
            (m) => `src/modules/${m}/${path.posix.basename(m)}.module.ts`
        ),
        ...platformModules.map(
            (p) => `src/platform/${p.area}/${p.name}.module.ts`
        ),
        ...EXTRA_DOOR_MODULES
    ]);
    for (const file of listFiles(path.join(root, 'src'))) {
        const rel = path.relative(root, file).split(path.sep).join('/');
        const allowed =
            rel === sharedModule ||
            rel.startsWith('src/app/') ||
            moduleFiles.has(rel);
        const code = /\.[cm]?[jt]sx?$/.test(rel);
        const misplaced = allowed
            ? code && leaksNestModule(parse(file), true)
            : code &&
              (/@\s*Module\s*\(/.test(fs.readFileSync(file, 'utf8')) ||
                  leaksNestModule(parse(file), false));
        if (!rel.endsWith('.spec.ts') && misplaced)
            findings.push({
                rule: 'module-decorator-location',
                file: rel,
                line: 1,
                text: path.basename(file)
            });
        if (
            rel.endsWith('.module.ts') &&
            rel !== sharedModule &&
            !rel.startsWith('src/app/') &&
            !rel.startsWith('src/modules/') &&
            !moduleFiles.has(rel)
        )
            findings.push({
                rule: 'module-outside-modules',
                file: rel,
                line: 1,
                text: path.basename(file)
            });
    }
    return findings;
}

/** Size allowlist entries that no longer exceed the limit; the list only shrinks. */
export function staleSizeEntries(root: string): ConventionFinding[] {
    const findings: ConventionFinding[] = [];
    for (const key of Object.keys(SIZE_ALLOWLIST)) {
        const [file, fn] = key.split(':');
        const abs = path.join(root, file);
        if (!fs.existsSync(abs)) {
            findings.push({
                rule: 'size-allowlist-stale',
                file,
                line: 1,
                text: key
            });
            continue;
        }
        const sf = parse(abs);
        if (!fn) {
            if (sf.text.split('\n').length <= MAX_FILE_LINES)
                findings.push({
                    rule: 'size-allowlist-stale',
                    file,
                    line: 1,
                    text: key
                });
            continue;
        }
        let over = false;
        visit(sf, (node) => {
            if (
                ts.isFunctionLike(node) &&
                (node as ts.FunctionLikeDeclaration).body &&
                functionName(node, sf) === fn
            ) {
                const start = lineOf(sf, node);
                const end = sf.getLineAndCharacterOfPosition(node.end).line + 1;
                if (end - start + 1 > MAX_FUNCTION_LINES) over = true;
            }
        });
        if (!over)
            findings.push({
                rule: 'size-allowlist-stale',
                file,
                line: 1,
                text: key
            });
    }
    return findings;
}

/** Rule ids of the Nest frame checks. */
const FRAME_RULES = {
    componentOnlyForDevices: 'component-only-for-devices',
    controllerName: 'controller-name',
    injectableRequired: 'injectable-required',
    noTypeImportForInjection: 'no-type-import-for-injection',
    staticModule: 'static-module',
    noModuleSingleton: 'no-module-singleton',
    classForState: 'class-for-state'
} as const satisfies Record<string, RuleId>;

type FrameRule = (typeof FRAME_RULES)[keyof typeof FRAME_RULES];

interface FrameHit {
    rule: FrameRule;
    line: number;
    text: string;
}

/** The RPC base class every controller extends; "Component" stays for device parts. */
const RPC_BASE_FILE = 'src/platform/rpc/component/Component.ts';
const INJECTED_FOLDERS = new Set(['controllers', 'services', 'workers']);

/** One imported name: its specifier, the exported name ('default', '*' or a name) and whether it is type-only. */
interface ImportBinding {
    spec: string;
    name: string;
    typeOnly: boolean;
}

function importBindings(sf: ts.SourceFile): Map<string, ImportBinding> {
    const out = new Map<string, ImportBinding>();
    for (const st of sf.statements) {
        if (
            ts.isImportEqualsDeclaration(st) &&
            ts.isExternalModuleReference(st.moduleReference) &&
            ts.isStringLiteral(st.moduleReference.expression)
        )
            out.set(st.name.text, {
                spec: st.moduleReference.expression.text,
                name: '*',
                typeOnly: st.isTypeOnly
            });
        if (
            !ts.isImportDeclaration(st) ||
            !ts.isStringLiteral(st.moduleSpecifier) ||
            !st.importClause
        )
            continue;
        const spec = st.moduleSpecifier.text;
        const clause = st.importClause;
        if (clause.name)
            out.set(clause.name.text, {
                spec,
                name: 'default',
                typeOnly: clause.isTypeOnly
            });
        const bindings = clause.namedBindings;
        if (bindings && ts.isNamespaceImport(bindings))
            out.set(bindings.name.text, {
                spec,
                name: '*',
                typeOnly: clause.isTypeOnly
            });
        if (bindings && ts.isNamedImports(bindings))
            for (const el of bindings.elements)
                out.set(el.name.text, {
                    spec,
                    name: (el.propertyName ?? el.name).text,
                    typeOnly: clause.isTypeOnly || el.isTypeOnly
                });
    }
    return out;
}

function isNestSpec(spec: string): boolean {
    return spec === NEST_COMMON || spec.startsWith(`${NEST_COMMON}/`);
}

/** True when `expr` calls Nest's `name` decorator factory, under any import alias or namespace. */
function isNestCall(
    expr: ts.Expression,
    bindings: Map<string, ImportBinding>,
    name: string
): boolean {
    if (!ts.isCallExpression(expr)) return false;
    const callee = unwrap(expr.expression);
    if (ts.isIdentifier(callee)) {
        const b = bindings.get(callee.text);
        return (
            b !== undefined &&
            !b.typeOnly &&
            isNestSpec(b.spec) &&
            b.name === name
        );
    }
    if (
        ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression) &&
        callee.name.text === name
    ) {
        const b = bindings.get(callee.expression.text);
        return (
            b !== undefined &&
            !b.typeOnly &&
            isNestSpec(b.spec) &&
            b.name === '*'
        );
    }
    return false;
}

/** True when `expr` calls the platform's `RpcController`, which applies `@Injectable()` itself. */
function isRpcControllerCall(
    expr: ts.Expression,
    bindings: Map<string, ImportBinding>
): boolean {
    if (!ts.isCallExpression(expr)) return false;
    const callee = unwrap(expr.expression);
    if (!ts.isIdentifier(callee)) return false;
    const b = bindings.get(callee.text);
    return (
        b !== undefined &&
        !b.typeOnly &&
        b.name === 'RpcController' &&
        /\/rpcCoreController\.util$/.test(b.spec)
    );
}

function hasNestDecorator(
    node: ts.Node,
    bindings: Map<string, ImportBinding>,
    name: string
): boolean {
    return (
        ts.canHaveDecorators(node) &&
        (ts.getDecorators(node) ?? []).some(
            (d) =>
                isNestCall(d.expression, bindings, name) ||
                (name === 'Injectable' &&
                    isRpcControllerCall(d.expression, bindings))
        )
    );
}

const ALIAS_ROOTS: ReadonlyArray<readonly [string, string]> = [
    ['@platform/', 'platform/'],
    ['@modules/', 'modules/'],
    ['@contracts/', 'types/api/']
];

/** The absolute path a `./`, `../` or project alias specifier points at, before the file extension is resolved. */
function specBase(fromFile: string, spec: string): string | undefined {
    if (spec.startsWith('.')) return path.resolve(path.dirname(fromFile), spec);
    const alias = ALIAS_ROOTS.find(([prefix]) => spec.startsWith(prefix));
    const srcAt = fromFile.lastIndexOf(`${path.sep}src${path.sep}`);
    if (!alias || srcAt === -1) return undefined;
    return path.join(
        fromFile.slice(0, srcAt),
        'src',
        alias[1],
        spec.slice(alias[0].length)
    );
}

function resolveRelative(fromFile: string, spec: string): string | undefined {
    const abs = specBase(fromFile, spec);
    if (abs === undefined) return undefined;
    const stem = abs.replace(/\.js$/, '');
    for (const candidate of [abs, `${stem}.ts`, path.join(abs, 'index.ts')])
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile())
            return candidate;
    return undefined;
}

function classLabel(cls: ts.ClassLikeDeclaration): string {
    if (cls.name) return cls.name.text;
    if (
        ts.isClassExpression(cls) &&
        ts.isVariableDeclaration(cls.parent) &&
        ts.isIdentifier(cls.parent.name)
    )
        return cls.parent.name.text;
    return '<anonymous>';
}

function classesOf(sf: ts.SourceFile): ts.ClassLikeDeclaration[] {
    const out: ts.ClassLikeDeclaration[] = [];
    visit(sf, (node) => {
        if (ts.isClassDeclaration(node) || ts.isClassExpression(node))
            out.push(node);
    });
    return out;
}

/** Answers whether a class extends the RPC base, following aliases, re-exports and subclasses across files. */
function rpcBaseHeritage(
    root: string
): (file: string, cls: ts.ClassLikeDeclaration) => boolean {
    const baseFile = path.join(root, RPC_BASE_FILE);
    const files = new Map<
        string,
        {sf: ts.SourceFile; bindings: Map<string, ImportBinding>}
    >();
    const memo = new Map<string, boolean>();
    const load = (
        file: string
    ): {sf: ts.SourceFile; bindings: Map<string, ImportBinding>} => {
        const cached = files.get(file);
        if (cached) return cached;
        const sf = parse(file);
        const entry = {sf, bindings: importBindings(sf)};
        files.set(file, entry);
        return entry;
    };
    const once = (key: string, fn: () => boolean): boolean => {
        const known = memo.get(key);
        if (known !== undefined) return known;
        // a cycle reads false while the key is in progress.
        memo.set(key, false);
        const result = fn();
        memo.set(key, result);
        return result;
    };

    const classExtends = (
        file: string,
        cls: ts.ClassLikeDeclaration
    ): boolean => {
        const clause = cls.heritageClauses?.find(
            (h) => h.token === ts.SyntaxKind.ExtendsKeyword
        );
        const type = clause?.types[0];
        return type ? valueIsBase(file, type.expression) : false;
    };

    const valueIsBase = (file: string, expr: ts.Expression): boolean => {
        const e = unwrap(expr);
        if (ts.isIdentifier(e)) return localIsBase(file, e.text);
        if (ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.expression)) {
            const b = load(file).bindings.get(e.expression.text);
            const target = b ? resolveRelative(file, b.spec) : undefined;
            return b?.name === '*' && target !== undefined
                ? exportIsBase(target, e.name.text)
                : false;
        }
        if (ts.isCallExpression(e))
            return (
                valueIsBase(file, e.expression) ||
                e.arguments.some((a) => valueIsBase(file, a))
            );
        if (ts.isClassExpression(e)) return classExtends(file, e);
        return false;
    };

    const localIsBase = (file: string, name: string): boolean =>
        once(`${file}#local#${name}`, () => {
            const {sf, bindings} = load(file);
            const b = bindings.get(name);
            if (b) {
                const target = resolveRelative(file, b.spec);
                return b.name !== '*' && target !== undefined
                    ? exportIsBase(target, b.name)
                    : false;
            }
            for (const st of sf.statements) {
                if (ts.isClassDeclaration(st) && st.name?.text === name)
                    return classExtends(file, st);
                if (ts.isVariableStatement(st))
                    for (const d of st.declarationList.declarations)
                        if (
                            ts.isIdentifier(d.name) &&
                            d.name.text === name &&
                            d.initializer
                        )
                            return valueIsBase(file, d.initializer);
            }
            return false;
        });

    const exportIsBase = (file: string, name: string): boolean => {
        if (file === baseFile)
            return name === 'default' || name === 'Component';
        return once(`${file}#export#${name}`, () => {
            const {sf} = load(file);
            for (const st of sf.statements) {
                if (ts.isExportDeclaration(st) && !st.isTypeOnly) {
                    const target =
                        st.moduleSpecifier &&
                        ts.isStringLiteral(st.moduleSpecifier)
                            ? resolveRelative(file, st.moduleSpecifier.text)
                            : undefined;
                    const clause = st.exportClause;
                    if (!clause) {
                        if (
                            target &&
                            name !== 'default' &&
                            exportIsBase(target, name)
                        )
                            return true;
                        continue;
                    }
                    if (!ts.isNamedExports(clause)) continue;
                    for (const el of clause.elements) {
                        if (el.isTypeOnly || el.name.text !== name) continue;
                        const local = (el.propertyName ?? el.name).text;
                        if (
                            target
                                ? exportIsBase(target, local)
                                : localIsBase(file, local)
                        )
                            return true;
                    }
                }
                if (
                    ts.isExportAssignment(st) &&
                    !st.isExportEquals &&
                    name === 'default'
                )
                    return valueIsBase(file, st.expression);
                if (
                    ts.isClassDeclaration(st) &&
                    hasModifier(st, ts.SyntaxKind.ExportKeyword)
                ) {
                    const isDefault = hasModifier(
                        st,
                        ts.SyntaxKind.DefaultKeyword
                    );
                    if (
                        (isDefault && name === 'default') ||
                        (!isDefault && st.name?.text === name)
                    )
                        return classExtends(file, st);
                }
                if (
                    ts.isVariableStatement(st) &&
                    hasModifier(st, ts.SyntaxKind.ExportKeyword)
                )
                    for (const d of st.declarationList.declarations)
                        if (
                            ts.isIdentifier(d.name) &&
                            d.name.text === name &&
                            d.initializer
                        )
                            return valueIsBase(file, d.initializer);
            }
            return false;
        });
    };

    return classExtends;
}

/** True when `file` exports `name` in any form. */
function exportsName(file: string, name: string, seen: Set<string>): boolean {
    const key = `${file}#exports#${name}`;
    if (seen.has(key)) return false;
    seen.add(key);
    for (const st of parse(file).statements) {
        if (ts.isExportDeclaration(st)) {
            const clause = st.exportClause;
            const target =
                st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier)
                    ? resolveRelative(file, st.moduleSpecifier.text)
                    : undefined;
            if (!clause) {
                if (
                    target &&
                    name !== 'default' &&
                    exportsName(target, name, seen)
                )
                    return true;
            } else if (ts.isNamespaceExport(clause)) {
                if (clause.name.text === name) return true;
            } else if (clause.elements.some((el) => el.name.text === name))
                return true;
            continue;
        }
        if (!hasModifier(st, ts.SyntaxKind.ExportKeyword)) continue;
        if (ts.isVariableStatement(st)) {
            if (
                st.declarationList.declarations.some(
                    (d) => ts.isIdentifier(d.name) && d.name.text === name
                )
            )
                return true;
            continue;
        }
        if (
            (ts.isClassDeclaration(st) ||
                ts.isFunctionDeclaration(st) ||
                ts.isInterfaceDeclaration(st) ||
                ts.isTypeAliasDeclaration(st) ||
                ts.isEnumDeclaration(st) ||
                ts.isModuleDeclaration(st)) &&
            st.name?.getText() === name
        )
            return true;
    }
    return false;
}

/** True when the local type alias `name` in `sf` reads only type-only names in its counted members. */
function aliasTypeOnly(
    sf: ts.SourceFile,
    bindings: Map<string, ImportBinding>,
    name: string,
    seen: Set<string>
): boolean {
    const key = `${sf.fileName}#alias#${name}`;
    if (seen.has(key)) return false;
    seen.add(key);
    const alias = sf.statements.find(
        (st): st is ts.TypeAliasDeclaration =>
            ts.isTypeAliasDeclaration(st) && st.name.text === name
    );
    return alias
        ? metadataTypes(alias.type).some((r) =>
              typeOnlyName(sf, bindings, r.typeName, seen)
          )
        : false;
}

/** True when `file` exports `name` as a type only, following relative re-exports and exported type aliases. */
function typeOnlyExport(
    file: string,
    name: string,
    seen: Set<string>
): boolean {
    const key = `${file}#${name}`;
    if (seen.has(key)) return false;
    seen.add(key);
    const sf = parse(file);
    const bindings = importBindings(sf);
    for (const st of sf.statements) {
        if (
            ts.isTypeAliasDeclaration(st) &&
            st.name.text === name &&
            hasModifier(st, ts.SyntaxKind.ExportKeyword)
        )
            return aliasTypeOnly(sf, bindings, name, seen);
        if (!ts.isExportDeclaration(st)) continue;
        const target =
            st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier)
                ? resolveRelative(file, st.moduleSpecifier.text)
                : undefined;
        const clause = st.exportClause;
        if (!clause) {
            // `export type *` makes every name it passes on type-only.
            if (
                target &&
                name !== 'default' &&
                (st.isTypeOnly
                    ? exportsName(target, name, new Set())
                    : typeOnlyExport(target, name, seen))
            )
                return true;
            continue;
        }
        if (ts.isNamespaceExport(clause)) {
            if (clause.name.text === name) return st.isTypeOnly;
            continue;
        }
        for (const el of clause.elements) {
            if (el.name.text !== name) continue;
            if (st.isTypeOnly || el.isTypeOnly) return true;
            const local = (el.propertyName ?? el.name).text;
            if (target) return typeOnlyExport(target, local, seen);
            const b = bindings.get(local);
            if (!b) return aliasTypeOnly(sf, bindings, local, seen);
            if (b.typeOnly) return true;
            const from = resolveRelative(file, b.spec);
            return (
                b.name !== '*' &&
                from !== undefined &&
                typeOnlyExport(from, b.name, seen)
            );
        }
    }
    return false;
}

/** Type references whose class Nest reads as metadata: the type itself and union, intersection or parenthesized members. */
function metadataTypes(type: ts.TypeNode): ts.TypeReferenceNode[] {
    if (ts.isTypeReferenceNode(type)) return [type];
    if (ts.isUnionTypeNode(type) || ts.isIntersectionTypeNode(type))
        return type.types.flatMap(metadataTypes);
    if (ts.isParenthesizedTypeNode(type)) return metadataTypes(type.type);
    return [];
}

/** True when a type name resolves to a type-only import, through local aliases and barrels. */
function typeOnlyName(
    sf: ts.SourceFile,
    bindings: Map<string, ImportBinding>,
    typeName: ts.EntityName,
    seen: Set<string>
): boolean {
    const members: string[] = [];
    let head: ts.EntityName = typeName;
    while (ts.isQualifiedName(head)) {
        members.unshift(head.right.text);
        head = head.left;
    }
    const b = bindings.get(head.text);
    if (b) {
        if (b.typeOnly) return true;
        const target = resolveRelative(sf.fileName, b.spec);
        if (!target) return false;
        if (b.name === '*')
            return (
                members.length > 0 && typeOnlyExport(target, members[0], seen)
            );
        return typeOnlyExport(target, b.name, seen);
    }
    return members.length === 0 && aliasTypeOnly(sf, bindings, head.text, seen);
}

/** Constructor parameters Nest resolves by their type, where that type is a type-only import. */
function typeImportedInjections(
    sf: ts.SourceFile,
    bindings: Map<string, ImportBinding>
): FrameHit[] {
    const hits: FrameHit[] = [];
    for (const cls of classesOf(sf)) {
        if (
            !hasNestDecorator(cls, bindings, 'Injectable') &&
            !hasNestDecorator(cls, bindings, 'Module')
        )
            continue;
        for (const member of cls.members) {
            if (!ts.isConstructorDeclaration(member)) continue;
            for (const param of member.parameters) {
                // @Inject(TOKEN) names the provider, so the type is not read.
                const tokenGiven = (ts.getDecorators(param) ?? []).some(
                    (d) =>
                        isNestCall(d.expression, bindings, 'Inject') &&
                        ts.isCallExpression(d.expression) &&
                        d.expression.arguments.length > 0
                );
                if (tokenGiven || !param.type) continue;
                for (const ref of metadataTypes(param.type))
                    if (typeOnlyName(sf, bindings, ref.typeName, new Set()))
                        hits.push({
                            rule: FRAME_RULES.noTypeImportForInjection,
                            line: lineOf(sf, param),
                            text: ref.typeName.getText(sf)
                        });
            }
        }
    }
    return hits;
}

function unwrapValue(expr: ts.Expression): ts.Expression {
    let e = unwrap(expr);
    while (ts.isSatisfiesExpression(e)) e = unwrap(e.expression);
    return e;
}

/** True when `node` sits in an `@Injectable()` class named `*Factory` (decision stage3-runtime-factories). */
function insideInjectableFactory(
    node: ts.Node,
    bindings: Map<string, ImportBinding>
): boolean {
    let cur = node.parent;
    while (cur && !ts.isClassDeclaration(cur)) cur = cur.parent;
    return (
        cur !== undefined &&
        cur.name?.text.endsWith('Factory') === true &&
        hasNestDecorator(cur, bindings, 'Injectable')
    );
}

/** True when a `new` runs while the module loads: outside any function or class body. */
function newAtLoad(node: ts.Node): boolean {
    if (ts.isNewExpression(node)) return true;
    if (ts.isFunctionLike(node) || ts.isClassLike(node)) return false;
    return (
        ts.forEachChild(node, (child) => newAtLoad(child) || undefined) ?? false
    );
}

/** Identifier names a declaration binds, through nested destructuring. */
function boundNames(name: ts.BindingName): string[] {
    if (ts.isIdentifier(name)) return [name.text];
    return name.elements.flatMap((el) =>
        ts.isBindingElement(el) ? boundNames(el.name) : []
    );
}

/** An object or array literal whose `new` runs while the module loads. */
function literalWithNew(value: ts.Expression): boolean {
    return (
        (ts.isObjectLiteralExpression(value) ||
            ts.isArrayLiteralExpression(value)) &&
        newAtLoad(value)
    );
}

/** Instances a module file exports, in any export form, inside exported namespaces too. */
function moduleSingletons(sf: ts.SourceFile): FrameHit[] {
    const hits: FrameHit[] = [];
    scanSingletons(sf, sf.statements, '', hits);
    return hits;
}

function scanSingletons(
    sf: ts.SourceFile,
    statements: readonly ts.Statement[],
    prefix: string,
    hits: FrameHit[]
): void {
    const hit = (node: ts.Node, text: string): void => {
        hits.push({
            rule: FRAME_RULES.noModuleSingleton,
            line: lineOf(sf, node),
            text: `${prefix}${text}`
        });
    };
    // first pass: names exported by a list or a default export, wherever they stand.
    const listed = new Set<string>();
    for (const st of statements) {
        if (
            ts.isExportDeclaration(st) &&
            !st.moduleSpecifier &&
            !st.isTypeOnly &&
            st.exportClause &&
            ts.isNamedExports(st.exportClause)
        )
            for (const el of st.exportClause.elements)
                if (!el.isTypeOnly)
                    listed.add((el.propertyName ?? el.name).text);
        if (ts.isExportAssignment(st)) {
            const value = unwrapValue(st.expression);
            if (ts.isIdentifier(value)) listed.add(value.text);
        }
    }
    const declarations = statements
        .filter(ts.isVariableStatement)
        .flatMap((st) => [...st.declarationList.declarations]);
    // names bound to an instance: by new, by a destructured literal holding one, or through another such name.
    const instances = new Set<string>();
    let grew = true;
    while (grew) {
        grew = false;
        for (const d of declarations) {
            const value = d.initializer && unwrapValue(d.initializer);
            if (!value) continue;
            const holds = ts.isIdentifier(d.name)
                ? ts.isNewExpression(value) ||
                  (ts.isIdentifier(value) && instances.has(value.text))
                : literalWithNew(value);
            for (const name of boundNames(d.name))
                if (holds && !instances.has(name)) {
                    instances.add(name);
                    grew = true;
                }
        }
    }
    // names exported by any route, through `const B = A` and `import B = A` aliases too.
    const exported = new Set(listed);
    for (const st of statements)
        if (hasModifier(st, ts.SyntaxKind.ExportKeyword)) {
            if (ts.isVariableStatement(st))
                for (const d of st.declarationList.declarations)
                    for (const name of boundNames(d.name)) exported.add(name);
            if (ts.isImportEqualsDeclaration(st)) exported.add(st.name.text);
        }
    grew = true;
    while (grew) {
        grew = false;
        for (const st of statements) {
            const pairs: [string, ts.Node | undefined][] = [];
            if (ts.isVariableStatement(st))
                for (const d of st.declarationList.declarations)
                    if (ts.isIdentifier(d.name))
                        pairs.push([
                            d.name.text,
                            d.initializer && unwrapValue(d.initializer)
                        ]);
            if (ts.isImportEqualsDeclaration(st))
                pairs.push([st.name.text, st.moduleReference]);
            for (const [name, source] of pairs)
                if (
                    exported.has(name) &&
                    source &&
                    ts.isIdentifier(source) &&
                    !exported.has(source.text)
                ) {
                    exported.add(source.text);
                    grew = true;
                }
        }
    }
    for (const st of statements) {
        if (ts.isVariableStatement(st)) {
            const exportedHere = hasModifier(st, ts.SyntaxKind.ExportKeyword);
            for (const d of st.declarationList.declarations) {
                if (ts.isIdentifier(d.name)) {
                    if (
                        instances.has(d.name.text) &&
                        (exportedHere || listed.has(d.name.text))
                    )
                        hit(d, d.name.text);
                    continue;
                }
                if (exportedHere) {
                    if (boundNames(d.name).some((n) => instances.has(n)))
                        hit(d, d.name.getText(sf));
                    continue;
                }
                for (const name of boundNames(d.name))
                    if (instances.has(name) && listed.has(name)) hit(d, name);
            }
        }
        if (
            ts.isExportAssignment(st) &&
            ts.isNewExpression(unwrapValue(st.expression))
        )
            hit(st, 'default');
        if (
            ts.isModuleDeclaration(st) &&
            (hasModifier(st, ts.SyntaxKind.ExportKeyword) ||
                exported.has(st.name.getText(sf)))
        )
            scanNamespace(sf, st, prefix, hits);
    }
}

function scanNamespace(
    sf: ts.SourceFile,
    ns: ts.ModuleDeclaration,
    prefix: string,
    hits: FrameHit[]
): void {
    const inner = `${prefix}${ns.name.getText(sf)}.`;
    if (ns.body && ts.isModuleBlock(ns.body))
        scanSingletons(sf, ns.body.statements, inner, hits);
    else if (ns.body && ts.isModuleDeclaration(ns.body))
        scanNamespace(sf, ns.body, inner, hits);
}

const SCOPED_FLAGS = ts.NodeFlags.Let | ts.NodeFlags.Const | ts.NodeFlags.Using;

function isMutableList(list: ts.VariableDeclarationList): boolean {
    const flags = list.flags & SCOPED_FLAGS;
    return flags === 0 || (flags & ts.NodeFlags.Let) !== 0;
}

/** `let` and `var` in blocks that run at load: block, if, loop bodies, try, switch, labels; a loop's own `var` too. */
function blockMutables(
    st: ts.Statement,
    push: (d: ts.VariableDeclaration) => void
): void {
    const loopVar = (init: ts.ForInitializer | undefined): void => {
        if (
            init &&
            ts.isVariableDeclarationList(init) &&
            (init.flags & SCOPED_FLAGS) === 0
        )
            init.declarations.forEach(push);
    };
    const nested = (s: ts.Statement | undefined): void => {
        if (s) blockMutables(s, push);
    };
    if (ts.isVariableStatement(st)) {
        if (isMutableList(st.declarationList))
            st.declarationList.declarations.forEach(push);
    } else if (ts.isBlock(st)) st.statements.forEach(nested);
    else if (ts.isIfStatement(st)) {
        nested(st.thenStatement);
        nested(st.elseStatement);
    } else if (ts.isForStatement(st)) {
        loopVar(st.initializer);
        nested(st.statement);
    } else if (ts.isForInStatement(st) || ts.isForOfStatement(st)) {
        loopVar(st.initializer);
        nested(st.statement);
    } else if (ts.isWhileStatement(st) || ts.isDoStatement(st))
        nested(st.statement);
    else if (ts.isTryStatement(st)) {
        nested(st.tryBlock);
        nested(st.catchClause?.block);
        nested(st.finallyBlock);
    } else if (ts.isSwitchStatement(st))
        for (const clause of st.caseBlock.clauses)
            clause.statements.forEach(nested);
    else if (ts.isLabeledStatement(st)) nested(st.statement);
}

const READONLY_TYPES = new Set(['ReadonlySet', 'ReadonlyMap', 'ReadonlyArray']);

/** True for a `ReadonlySet<...>`, `ReadonlyMap<...>`, `ReadonlyArray<...>` or `readonly T[]` annotation. */
function readonlyAnnotation(type: ts.TypeNode | undefined): boolean {
    if (!type) return false;
    if (ts.isTypeOperatorNode(type))
        return type.operator === ts.SyntaxKind.ReadonlyKeyword;
    return (
        ts.isTypeReferenceNode(type) &&
        ts.isIdentifier(type.typeName) &&
        READONLY_TYPES.has(type.typeName.text)
    );
}

/** True for Nest's `Provider[]` or `Type[]` (a list of module classes), `readonly` or `Array<...>` too. */
function nestProviderList(
    type: ts.TypeNode | undefined,
    bindings: Map<string, ImportBinding>
): boolean {
    let t = type;
    if (t && ts.isTypeOperatorNode(t)) t = t.type;
    const element =
        t && ts.isArrayTypeNode(t)
            ? t.elementType
            : t &&
                ts.isTypeReferenceNode(t) &&
                ts.isIdentifier(t.typeName) &&
                t.typeName.text === 'Array'
              ? t.typeArguments?.[0]
              : undefined;
    if (
        !element ||
        !ts.isTypeReferenceNode(element) ||
        !ts.isIdentifier(element.typeName)
    )
        return false;
    const b = bindings.get(element.typeName.text);
    return (
        b !== undefined &&
        isNestSpec(b.spec) &&
        (b.name === 'Provider' || b.name === 'Type')
    );
}

/** Module state that belongs in a class: top-level `let`/`var` (in blocks too) and a top-level `const` that builds an instance at load or holds an array. */
function topLevelMutables(
    sf: ts.SourceFile,
    singletons: ReadonlySet<string>,
    providersFile: boolean
): FrameHit[] {
    const bindings = importBindings(sf);
    const hits: FrameHit[] = [];
    const push = (d: ts.VariableDeclaration): void => {
        hits.push({
            rule: FRAME_RULES.classForState,
            line: lineOf(sf, d),
            text: d.name.getText(sf)
        });
    };
    for (const st of sf.statements) {
        if (!ts.isVariableStatement(st) || isMutableList(st.declarationList)) {
            blockMutables(st, push);
            continue;
        }
        if ((st.declarationList.flags & ts.NodeFlags.Const) === 0) continue;
        for (const d of st.declarationList.declarations) {
            const value = d.initializer && unwrapValue(d.initializer);
            // an exported instance is reported once, as no-module-singleton.
            if (singletons.has(`${lineOf(sf, d)}|${d.name.getText(sf)}`))
                continue;
            // the annotation states the value is never changed.
            if (readonlyAnnotation(d.type)) continue;
            // the module's provider lists are Nest configuration, not state.
            if (providersFile && nestProviderList(d.type, bindings)) continue;
            // any `new` that runs at load builds state, even inside an object or a call.
            if (
                value &&
                (newAtLoad(value) || ts.isArrayLiteralExpression(value))
            )
                push(d);
        }
    }
    return hits;
}

/** The Nest frame rules for one source file of an enrolled module; `folder` is its first folder under the module. */
function frameHits(
    file: string,
    sf: ts.SourceFile,
    folder: string,
    extendsRpcBase: (file: string, cls: ts.ClassLikeDeclaration) => boolean,
    providersFile: boolean
): FrameHit[] {
    const bindings = importBindings(sf);
    const hits: FrameHit[] = [];
    for (const cls of classesOf(sf)) {
        const at = {line: lineOf(sf, cls), text: classLabel(cls)};
        if (folder !== 'controllers' && extendsRpcBase(file, cls))
            hits.push({rule: FRAME_RULES.componentOnlyForDevices, ...at});
        if (folder === 'controllers' && !at.text.endsWith('Controller'))
            hits.push({rule: FRAME_RULES.controllerName, ...at});
        if (
            INJECTED_FOLDERS.has(folder) &&
            !hasNestDecorator(cls, bindings, 'Injectable')
        )
            hits.push({rule: FRAME_RULES.injectableRequired, ...at});
    }
    hits.push(...typeImportedInjections(sf, bindings));
    const singletons = moduleSingletons(sf);
    hits.push(...singletons);
    if (folder !== 'utils')
        hits.push(
            ...topLevelMutables(
                sf,
                new Set(singletons.map((h) => `${h.line}|${h.text}`)),
                providersFile
            )
        );
    return hits;
}

function memberName(member: ts.ClassElement, sf: ts.SourceFile): string {
    const name = member.name;
    if (!name) return '';
    if (ts.isComputedPropertyName(name))
        return ts.isStringLiteralLike(name.expression)
            ? name.expression.text
            : name.getText(sf);
    return ts.isIdentifier(name) || ts.isStringLiteralLike(name)
        ? name.text
        : name.getText(sf);
}

const CLASS_MUTATORS = new Set([
    'assign',
    'defineProperty',
    'defineProperties',
    'setPrototypeOf'
]);

/** The module file declares a Nest `@Module` class with no base class, no static member and nothing added from outside. */
function staticModuleHits(sf: ts.SourceFile): FrameHit[] {
    const bindings = importBindings(sf);
    const modules = sf.statements
        .filter(ts.isClassDeclaration)
        .filter((c) => hasNestDecorator(c, bindings, 'Module'));
    const hits: FrameHit[] = [];
    const hit = (node: ts.Node, text: string): void => {
        hits.push({
            rule: FRAME_RULES.staticModule,
            line: lineOf(sf, node),
            text
        });
    };
    if (modules.length === 0)
        hits.push({
            rule: FRAME_RULES.staticModule,
            line: 1,
            text: 'no @Module'
        });
    const names = new Set<string>();
    for (const cls of modules) {
        if (cls.name) names.add(cls.name.text);
        for (const clause of cls.heritageClauses ?? [])
            if (clause.token === ts.SyntaxKind.ExtendsKeyword)
                hit(
                    clause,
                    `extends ${clause.types[0]?.expression.getText(sf)}`
                );
        for (const member of cls.members) {
            if (ts.isClassStaticBlockDeclaration(member))
                hit(member, 'static {}');
            else if (hasModifier(member, ts.SyntaxKind.StaticKeyword))
                hit(member, memberName(member, sf));
        }
    }
    const moduleClass = (expr: ts.Expression): string | undefined => {
        const e = unwrap(expr);
        return ts.isIdentifier(e) && names.has(e.text) ? e.text : undefined;
    };
    visit(sf, (node) => {
        if (
            ts.isBinaryExpression(node) &&
            node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
            node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
        ) {
            const left = unwrap(node.left);
            const owner =
                (ts.isPropertyAccessExpression(left) ||
                    ts.isElementAccessExpression(left)) &&
                moduleClass(left.expression);
            if (owner && ts.isPropertyAccessExpression(left))
                hit(node, `${owner}.${left.name.text}`);
            else if (owner && ts.isElementAccessExpression(left))
                hit(
                    node,
                    `${owner}.${
                        ts.isStringLiteralLike(left.argumentExpression)
                            ? left.argumentExpression.text
                            : left.argumentExpression.getText(sf)
                    }`
                );
        }
        if (ts.isCallExpression(node)) {
            const callee = unwrap(node.expression);
            const owner = node.arguments[0] && moduleClass(node.arguments[0]);
            if (
                owner &&
                ts.isPropertyAccessExpression(callee) &&
                ts.isIdentifier(callee.expression) &&
                ['Object', 'Reflect'].includes(callee.expression.text) &&
                CLASS_MUTATORS.has(callee.name.text)
            )
                hit(
                    node,
                    `${callee.expression.text}.${callee.name.text}(${owner})`
                );
        }
    });
    return hits;
}

/** A class, function or variable declaration a name resolves to. */
interface ResolvedDecl {
    file: string;
    node: ts.ClassDeclaration | ts.FunctionDeclaration | ts.VariableDeclaration;
}

/** The declaration behind a local name of `file`, through relative imports. */
function resolveLocal(
    file: string,
    name: string,
    seen: Set<string>
): ResolvedDecl | undefined {
    const key = `${file}#local#${name}`;
    if (seen.has(key)) return undefined;
    seen.add(key);
    const sf = parse(file);
    for (const st of sf.statements) {
        if (
            (ts.isClassDeclaration(st) || ts.isFunctionDeclaration(st)) &&
            st.name?.text === name
        )
            return {file, node: st};
        if (ts.isVariableStatement(st))
            for (const d of st.declarationList.declarations)
                if (ts.isIdentifier(d.name) && d.name.text === name)
                    return {file, node: d};
    }
    const b = importBindings(sf).get(name);
    const target = b ? resolveRelative(file, b.spec) : undefined;
    return b && !b.typeOnly && b.name !== '*' && target
        ? resolveExport(target, b.name, seen)
        : undefined;
}

/** The declaration `file` exports as `name`, through relative re-exports. */
function resolveExport(
    file: string,
    name: string,
    seen: Set<string>
): ResolvedDecl | undefined {
    const key = `${file}#export#${name}`;
    if (seen.has(key)) return undefined;
    seen.add(key);
    for (const st of parse(file).statements) {
        if (
            (ts.isClassDeclaration(st) || ts.isFunctionDeclaration(st)) &&
            hasModifier(st, ts.SyntaxKind.ExportKeyword) &&
            (hasModifier(st, ts.SyntaxKind.DefaultKeyword)
                ? 'default'
                : st.name?.text) === name
        )
            return {file, node: st};
        if (
            ts.isVariableStatement(st) &&
            hasModifier(st, ts.SyntaxKind.ExportKeyword)
        )
            for (const d of st.declarationList.declarations)
                if (ts.isIdentifier(d.name) && d.name.text === name)
                    return {file, node: d};
        if (
            ts.isExportAssignment(st) &&
            !st.isExportEquals &&
            name === 'default' &&
            ts.isIdentifier(st.expression)
        )
            return resolveLocal(file, st.expression.text, seen);
        if (!ts.isExportDeclaration(st) || st.isTypeOnly) continue;
        const target =
            st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier)
                ? resolveRelative(file, st.moduleSpecifier.text)
                : undefined;
        const clause = st.exportClause;
        if (!clause) {
            const found =
                target && name !== 'default'
                    ? resolveExport(target, name, seen)
                    : undefined;
            if (found) return found;
            continue;
        }
        if (!ts.isNamedExports(clause)) continue;
        for (const el of clause.elements) {
            if (el.isTypeOnly || el.name.text !== name) continue;
            const local = (el.propertyName ?? el.name).text;
            return target
                ? resolveExport(target, local, seen)
                : resolveLocal(file, local, seen);
        }
    }
    return undefined;
}

/** A class a providers list builds, or a providers form the checker cannot follow. */
interface ProviderWalk {
    classes: {file: string; cls: ts.ClassLikeDeclaration}[];
    unresolved: {file: string; line: number; text: string}[];
    /** Every non-test source file of the module, where a list may be changed. */
    moduleFiles: readonly string[];
}

const ARRAY_ADDERS = new Set(['push', 'unshift', 'splice']);

/** True when the list declared by `decl` in `listFile` gains entries anywhere in `files`: `X.push(...)`, `X[i] = ...`, under any import name. */
function listChanged(
    listFile: string,
    decl: ts.VariableDeclaration,
    files: readonly string[]
): boolean {
    const isList = (found: ResolvedDecl | undefined): boolean =>
        found !== undefined &&
        found.file === listFile &&
        found.node.pos === decl.pos;
    for (const file of new Set([listFile, ...files])) {
        const sf = parse(file);
        const names = new Set<string>();
        const spaces = new Map<string, string>();
        if (file === listFile && ts.isIdentifier(decl.name))
            names.add(decl.name.text);
        for (const [local, b] of importBindings(sf)) {
            const target = b.typeOnly
                ? undefined
                : resolveRelative(file, b.spec);
            if (!target) continue;
            if (b.name === '*') spaces.set(local, target);
            else if (isList(resolveExport(target, b.name, new Set())))
                names.add(local);
        }
        const refers = (expr: ts.Expression): boolean => {
            const e = unwrapValue(expr);
            if (ts.isIdentifier(e)) return names.has(e.text);
            if (
                !ts.isPropertyAccessExpression(e) ||
                !ts.isIdentifier(e.expression)
            )
                return false;
            const target = spaces.get(e.expression.text);
            return (
                target !== undefined &&
                isList(resolveExport(target, e.name.text, new Set()))
            );
        };
        // `const A = X` makes A the same list.
        let grew = true;
        while (grew) {
            grew = false;
            for (const st of sf.statements)
                if (ts.isVariableStatement(st))
                    for (const d of st.declarationList.declarations)
                        if (
                            ts.isIdentifier(d.name) &&
                            !names.has(d.name.text) &&
                            d.initializer &&
                            refers(d.initializer)
                        ) {
                            names.add(d.name.text);
                            grew = true;
                        }
        }
        let changed = false;
        visit(sf, (node) => {
            if (
                ts.isCallExpression(node) &&
                ts.isPropertyAccessExpression(node.expression) &&
                ARRAY_ADDERS.has(node.expression.name.text) &&
                refers(node.expression.expression)
            )
                changed = true;
            if (
                ts.isBinaryExpression(node) &&
                node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
                ts.isElementAccessExpression(node.left) &&
                refers(node.left.expression)
            )
                changed = true;
        });
        if (changed) return true;
    }
    return false;
}

/** Return values of a function body: its expression, or each `return` outside nested functions. */
function returnedValues(body: ts.ConciseBody): ts.Expression[] {
    if (!ts.isBlock(body)) return [body];
    const out: ts.Expression[] = [];
    const walk = (node: ts.Node): void => {
        if (ts.isFunctionLike(node) || ts.isClassLike(node)) return;
        if (ts.isReturnStatement(node) && node.expression)
            out.push(node.expression);
        ts.forEachChild(node, walk);
    };
    body.statements.forEach(walk);
    return out;
}

/** Walks a providers expression for built classes and fails closed on any form it cannot follow. */
function walkProviders(
    file: string,
    expr: ts.Expression,
    walk: ProviderWalk,
    active: Set<string>
): void {
    const sf = parse(file);
    const e = unwrapValue(expr);
    const unresolved = (node: ts.Node, why = node.getText(sf)): void => {
        walk.unresolved.push({
            file,
            line: lineOf(sf, node),
            text: `cannot resolve provider: ${why.split('\n')[0]}`
        });
    };
    const follow = (decl: ResolvedDecl, at: ts.Node): void => {
        const key = `${decl.file}:${decl.node.pos}`;
        if (active.has(key)) {
            unresolved(at);
            return;
        }
        active.add(key);
        const node = decl.node;
        if (ts.isClassDeclaration(node))
            walk.classes.push({file: decl.file, cls: node});
        else if (ts.isFunctionDeclaration(node)) {
            if (!node.body) unresolved(at);
            else
                for (const value of returnedValues(node.body))
                    walkProviders(decl.file, value, walk, active);
        } else if (!node.initializer) unresolved(at);
        else {
            const value = unwrapValue(node.initializer);
            if (ts.isClassExpression(value))
                walk.classes.push({file: decl.file, cls: value});
            else if (
                ts.isIdentifier(node.name) &&
                listChanged(decl.file, node, walk.moduleFiles)
            )
                walk.unresolved.push({
                    file: decl.file,
                    line: lineOf(node.getSourceFile(), node),
                    text: `cannot resolve provider: ${node.name.text} is changed after its declaration`
                });
            else if (
                ts.isArrowFunction(value) ||
                ts.isFunctionExpression(value)
            )
                for (const v of returnedValues(value.body))
                    walkProviders(decl.file, v, walk, active);
            else walkProviders(decl.file, value, walk, active);
        }
        active.delete(key);
    };
    const bindings = importBindings(sf);
    const external = (name: string): boolean => {
        const b = bindings.get(name);
        return b !== undefined && !b.spec.startsWith('.');
    };
    if (ts.isIdentifier(e)) {
        if (external(e.text)) return;
        const decl = resolveLocal(file, e.text, new Set());
        if (decl) follow(decl, e);
        else unresolved(e);
        return;
    }
    if (ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.expression)) {
        const b = bindings.get(e.expression.text);
        if (b && !b.spec.startsWith('.')) return;
        const target =
            b?.name === '*' ? resolveRelative(file, b.spec) : undefined;
        const decl = target
            ? resolveExport(target, e.name.text, new Set())
            : undefined;
        if (decl) follow(decl, e);
        else unresolved(e);
        return;
    }
    if (ts.isArrayLiteralExpression(e)) {
        for (const el of e.elements)
            walkProviders(
                file,
                ts.isSpreadElement(el) ? el.expression : el,
                walk,
                active
            );
        return;
    }
    if (ts.isConditionalExpression(e)) {
        walkProviders(file, e.whenTrue, walk, active);
        walkProviders(file, e.whenFalse, walk, active);
        return;
    }
    if (ts.isClassExpression(e)) {
        walk.classes.push({file, cls: e});
        return;
    }
    if (ts.isCallExpression(e)) {
        const callee = unwrapValue(e.expression);
        if (
            ts.isPropertyAccessExpression(callee) &&
            callee.name.text === 'concat'
        ) {
            walkProviders(file, callee.expression, walk, active);
            for (const arg of e.arguments)
                walkProviders(file, arg, walk, active);
            return;
        }
        const decl =
            ts.isIdentifier(callee) && !external(callee.text)
                ? resolveLocal(file, callee.text, new Set())
                : undefined;
        if (decl && !ts.isClassDeclaration(decl.node)) follow(decl, e);
        else if (!(ts.isIdentifier(callee) && external(callee.text)))
            unresolved(e);
        return;
    }
    if (ts.isObjectLiteralExpression(e)) {
        for (const prop of e.properties) {
            if (ts.isSpreadAssignment(prop)) {
                unresolved(prop);
                continue;
            }
            const key =
                prop.name && ts.isIdentifier(prop.name) ? prop.name.text : '';
            if (key !== 'useClass' && key !== 'useExisting') continue;
            if (ts.isPropertyAssignment(prop))
                walkProviders(file, prop.initializer, walk, active);
            else if (ts.isShorthandPropertyAssignment(prop))
                walkProviders(file, prop.name, walk, active);
            else unresolved(prop);
        }
        return;
    }
    unresolved(e);
}

/** Static name of an object member: identifier, string or a computed string; undefined when only known at run time. */
function staticKey(name: ts.PropertyName | undefined): string | undefined {
    if (!name) return undefined;
    if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) return name.text;
    if (
        ts.isComputedPropertyName(name) &&
        ts.isStringLiteralLike(name.expression)
    )
        return name.expression.text;
    return undefined;
}

/** Finds `providers` in `@Module(...)` options through constants, imports and spreads; fails closed on anything else. */
function walkModuleOptions(
    file: string,
    expr: ts.Expression,
    walk: ProviderWalk,
    active: Set<string>
): void {
    const e = unwrapValue(expr);
    const unresolved = (node: ts.Node): void => {
        const owner = node.getSourceFile();
        walk.unresolved.push({
            file,
            line: lineOf(owner, node),
            text: `cannot resolve module options: ${node.getText(owner).split('\n')[0]}`
        });
    };
    if (ts.isIdentifier(e)) {
        const decl = resolveLocal(file, e.text, new Set());
        const key = decl ? `${decl.file}:${decl.node.pos}` : '';
        if (
            !decl ||
            !ts.isVariableDeclaration(decl.node) ||
            !decl.node.initializer ||
            active.has(key)
        ) {
            unresolved(e);
            return;
        }
        active.add(key);
        walkModuleOptions(decl.file, decl.node.initializer, walk, active);
        active.delete(key);
        return;
    }
    if (!ts.isObjectLiteralExpression(e)) {
        unresolved(e);
        return;
    }
    for (const prop of e.properties) {
        if (ts.isSpreadAssignment(prop)) {
            walkModuleOptions(file, prop.expression, walk, active);
            continue;
        }
        const key = staticKey(prop.name);
        if (key === undefined) unresolved(prop);
        else if (key !== 'providers') continue;
        else if (ts.isPropertyAssignment(prop))
            walkProviders(file, prop.initializer, walk, new Set());
        else if (ts.isShorthandPropertyAssignment(prop))
            walkProviders(file, prop.name, walk, new Set());
        else unresolved(prop);
    }
}

/** Classes the module's `@Module({providers})` builds that live in the module and lack `@Injectable()`, and providers forms it cannot follow. */
function undecoratedProviders(
    moduleDirs: readonly string[],
    entryFile: string
): {file: string; line: number; text: string}[] {
    const sf = parse(entryFile);
    const bindings = importBindings(sf);
    const testOf = (d: string): string => `${path.join(d, 'test')}${path.sep}`;
    const walk: ProviderWalk = {
        classes: [],
        unresolved: [],
        moduleFiles: moduleDirs.flatMap((d) =>
            listFiles(d).filter(
                (f) => f.endsWith('.ts') && !f.startsWith(testOf(d))
            )
        )
    };
    for (const cls of sf.statements.filter(ts.isClassDeclaration))
        for (const d of ts.getDecorators(cls) ?? []) {
            if (
                !isNestCall(d.expression, bindings, 'Module') ||
                !ts.isCallExpression(d.expression)
            )
                continue;
            const options = d.expression.arguments[0];
            if (options) walkModuleOptions(entryFile, options, walk, new Set());
        }
    const out: {file: string; line: number; text: string}[] = [];
    const reported = new Set<string>();
    const once = (hit: {file: string; line: number; text: string}): void => {
        const key = `${hit.file}:${hit.line}:${hit.text}`;
        if (reported.has(key)) return;
        reported.add(key);
        out.push(hit);
    };
    for (const {file, cls} of walk.classes) {
        const moduleDir = moduleDirs.find((d) =>
            file.startsWith(`${d}${path.sep}`)
        );
        if (!moduleDir) continue;
        const folder = layerFolder(path.relative(moduleDir, file));
        if (
            file.startsWith(testOf(moduleDir)) ||
            // the folder check already reports classes in these folders.
            INJECTED_FOLDERS.has(folder)
        )
            continue;
        const owner = cls.getSourceFile();
        if (!hasNestDecorator(cls, importBindings(owner), 'Injectable'))
            once({file, line: lineOf(owner, cls), text: classLabel(cls)});
    }
    for (const hit of walk.unresolved) once(hit);
    return out;
}
