import * as fs from 'node:fs';
import * as path from 'node:path';

import ts from 'typescript';

import {
    type CleanFinding,
    finding,
    hasExport,
    listTs,
    type ModuleFile,
    production,
    visit
} from './common';

const NAME_CALLS = new Set([
    'RpcMethod',
    'RpcController',
    'RequirePermission',
    'Expose',
    'CrudPermission',
    'emit',
    'publish',
    'incrementCounter',
    'setGauge',
    'observeHistogram'
]);

function calleeName(expr: ts.Expression): string {
    if (ts.isPropertyAccessExpression(expr)) return expr.name.text;
    if (ts.isIdentifier(expr)) return expr.text;
    return '';
}

/** R17: RPC method, event, permission and metric names come from constant tables, not retyped strings. */
export function namedConstants(files: readonly ModuleFile[]): CleanFinding[] {
    const out: CleanFinding[] = [];
    for (const f of production(files))
        visit(f.source, (n) => {
            if (!ts.isCallExpression(n)) return;
            const first = n.arguments[0];
            if (
                first &&
                ts.isStringLiteralLike(first) &&
                NAME_CALLS.has(calleeName(n.expression))
            )
                out.push(
                    finding(
                        'no-literal-names',
                        f,
                        n,
                        `${calleeName(n.expression)}(${first.getText(f.source)})`
                    )
                );
        });
    return out;
}

/** R18: no empty catch; RpcError only in api/. */
export function errors(files: readonly ModuleFile[]): CleanFinding[] {
    const out: CleanFinding[] = [];
    for (const f of production(files))
        visit(f.source, (n) => {
            if (ts.isCatchClause(n) && n.block.statements.length === 0)
                out.push(finding('no-empty-catch', f, n, 'empty catch'));
            if (
                ts.isIdentifier(n) &&
                n.text === 'RpcError' &&
                !f.inner.startsWith('api/') &&
                !ts.isImportSpecifier(n.parent)
            )
                out.push(finding('domain-error-outside-api', f, n, 'RpcError'));
        });
    return out;
}

const HELPER =
    /^(isRecord|sha256|errorMessage|errorMessageOf|formatError|toErrorMessage|redact\w*)$/;

/** R19: generic helpers exist once, in platform shared utils. */
export function duplicateHelpers(files: readonly ModuleFile[]): CleanFinding[] {
    const out: CleanFinding[] = [];
    for (const f of production(files))
        visit(f.source, (n) => {
            const name =
                (ts.isFunctionDeclaration(n) && n.name?.text) ||
                (ts.isVariableDeclaration(n) &&
                    ts.isIdentifier(n.name) &&
                    n.name.text) ||
                '';
            if (name && HELPER.test(name))
                out.push(finding('duplicate-helper', f, n, name));
        });
    return out;
}

const SHARED_TYPE_HOMES = /^(application\/types|ports|public|api\/dto)\//;

/** R20: no any, no `as unknown as`, at most 4 positional parameters, shared types in application/types/. */
export function typeHygiene(files: readonly ModuleFile[]): CleanFinding[] {
    const out: CleanFinding[] = [];
    for (const f of production(files)) {
        visit(f.source, (n) => {
            if (n.kind === ts.SyntaxKind.AnyKeyword)
                out.push(finding('no-any', f, n, 'any'));
            if (
                ts.isAsExpression(n) &&
                ts.isAsExpression(n.expression) &&
                n.expression.type.kind === ts.SyntaxKind.UnknownKeyword
            )
                out.push(finding('no-double-cast', f, n, 'as unknown as'));
            if (
                (ts.isFunctionDeclaration(n) ||
                    ts.isMethodDeclaration(n) ||
                    ts.isArrowFunction(n) ||
                    ts.isFunctionExpression(n)) &&
                n.parameters.length > 4
            )
                out.push(
                    finding(
                        'max-params',
                        f,
                        n,
                        `${n.parameters.length} parameters`
                    )
                );
        });
        if (!SHARED_TYPE_HOMES.test(f.inner))
            for (const s of f.source.statements)
                if (
                    (ts.isInterfaceDeclaration(s) ||
                        ts.isTypeAliasDeclaration(s)) &&
                    hasExport(s)
                )
                    out.push(
                        finding('shared-type-location', f, s, s.name.text)
                    );
    }
    return out;
}

/** R21: process.env only in platform config, no console, named exports only. */
export function configLoggingExports(
    files: readonly ModuleFile[]
): CleanFinding[] {
    const out: CleanFinding[] = [];
    for (const f of production(files)) {
        visit(f.source, (n) => {
            if (
                ts.isPropertyAccessExpression(n) &&
                ts.isIdentifier(n.expression) &&
                n.expression.text === 'process' &&
                n.name.text === 'env'
            )
                out.push(finding('no-process-env', f, n, 'process.env'));
            if (
                ts.isPropertyAccessExpression(n) &&
                ts.isIdentifier(n.expression) &&
                n.expression.text === 'console'
            )
                out.push(finding('no-console', f, n, `console.${n.name.text}`));
        });
        for (const s of f.source.statements)
            if (
                ts.isExportAssignment(s) ||
                (ts.canHaveModifiers(s) &&
                    (ts.getModifiers(s) ?? []).some(
                        (m) => m.kind === ts.SyntaxKind.DefaultKeyword
                    ))
            )
                out.push(finding('no-default-export', f, s, 'export default'));
    }
    return out;
}

const WORD = /[A-Za-z_$][\w$]*/g;
const wordFiles = new Map<string, Map<string, Set<string>>>();

/** word -> files that mention it, over src and test of the backend, cached per root. */
function wordIndex(root: string): Map<string, Set<string>> {
    const cached = wordFiles.get(root);
    if (cached) return cached;
    const index = new Map<string, Set<string>>();
    for (const dir of ['src', 'test'])
        for (const abs of listTs(path.join(root, dir))) {
            const rel = path.relative(root, abs).split(path.sep).join('/');
            for (const w of new Set(fs.readFileSync(abs, 'utf8').match(WORD))) {
                const set = index.get(w) ?? new Set<string>();
                set.add(rel);
                index.set(w, set);
            }
        }
    wordFiles.set(root, index);
    return index;
}

export function clearWordIndex(): void {
    wordFiles.clear();
}

function exportedNames(sf: ts.SourceFile): ts.Node[] {
    return sf.statements.filter(
        (s) =>
            hasExport(s) &&
            (ts.isClassDeclaration(s) ||
                ts.isFunctionDeclaration(s) ||
                ts.isInterfaceDeclaration(s) ||
                ts.isTypeAliasDeclaration(s) ||
                ts.isEnumDeclaration(s) ||
                ts.isVariableStatement(s))
    );
}

function namesOf(s: ts.Node): string[] {
    if (ts.isVariableStatement(s))
        return s.declarationList.declarations.flatMap((d) =>
            ts.isIdentifier(d.name) ? [d.name.text] : []
        );
    const name = (s as ts.ClassDeclaration).name;
    return name ? [name.text] : [];
}

/** R20: no unused export: the name must appear in some other file under src or test. */
export function unusedExports(
    root: string,
    files: readonly ModuleFile[]
): CleanFinding[] {
    const index = wordIndex(root);
    const out: CleanFinding[] = [];
    for (const f of production(files))
        for (const s of exportedNames(f.source))
            for (const name of namesOf(s)) {
                const users = [...(index.get(name) ?? [])].filter(
                    (u) => u !== f.file
                );
                if (users.length === 0)
                    out.push(finding('unused-export', f, s, name));
            }
    return out;
}
