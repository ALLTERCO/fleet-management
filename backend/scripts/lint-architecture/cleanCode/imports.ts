import {builtinModules} from 'node:module';
import * as path from 'node:path';

import ts from 'typescript';

import {type CleanFinding, finding, type ModuleFile, visit} from './common';

const BUILTINS = new Set(builtinModules);

function specOf(n: ts.Node): string | undefined {
    if (
        (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) &&
        n.moduleSpecifier &&
        ts.isStringLiteral(n.moduleSpecifier)
    )
        return n.moduleSpecifier.text;
    if (
        ts.isCallExpression(n) &&
        n.expression.kind === ts.SyntaxKind.ImportKeyword &&
        n.arguments[0] &&
        ts.isStringLiteralLike(n.arguments[0])
    )
        return n.arguments[0].text;
    return undefined;
}

const ALIAS_PREFIXES = ['@platform/', '@modules/', '@contracts/', '@test/'];

/** A dynamic `import('@platform/...')`: tsc keeps it as Node's ESM import(), which the require-only alias hook in polyfills.ts never sees. */
function isRuntimeAliasImportCall(n: ts.Node, spec: string): boolean {
    return (
        ts.isCallExpression(n) &&
        n.expression.kind === ts.SyntaxKind.ImportKeyword &&
        ALIAS_PREFIXES.some((prefix) => spec.startsWith(prefix))
    );
}

/**
 * Why an alias import breaks R15; undefined for `@platform/<area>...`,
 * `@modules/<m>/public...`, `@contracts/...` (the API contract shapes) and, in
 * test files, `@test/...` (the shared test helpers). A module file may also
 * import another module's `<m>/<m>.module`, which Nest needs to inject its facade.
 */
export function aliasProblem(
    module: string,
    spec: string,
    where: {inTest?: boolean; inModuleFile?: boolean} = {}
): string | undefined {
    const parts = spec.split('/');
    if (parts[0] === '@contracts')
        return parts.length >= 2 && parts[1] !== ''
            ? undefined
            : `${spec}: use @contracts/<file>`;
    if (parts[0] === '@test')
        return where.inTest ? undefined : `${spec}: @test is for test files`;
    if (parts[0] === '@platform')
        return parts.length >= 2 && parts[1] !== ''
            ? undefined
            : `${spec}: use @platform/<area>`;
    if (parts[0] !== '@modules') return undefined;
    const at = parts.indexOf('public');
    const rest = parts.slice(1).join('/');
    const target = parts.slice(1, at === -1 ? undefined : at).join('/');
    if (target === module || rest.startsWith(`${module}/`))
        return `${spec}: own module code is imported by a relative path`;
    if (
        where.inModuleFile &&
        parts.length === 3 &&
        parts[2] === `${parts[1]}.module`
    )
        return undefined;
    return at >= 2
        ? undefined
        : `${spec}: another module is imported only through @modules/<m>/public`;
}

/** R15: code outside the own module comes in through `@platform/<area>` or `@modules/<m>/public`, never `../`. */
export function importPaths(
    module: string,
    files: readonly ModuleFile[]
): CleanFinding[] {
    const out: CleanFinding[] = [];
    for (const f of files) {
        visit(f.source, (n) => {
            const spec = specOf(n);
            if (spec === undefined) return;
            if (!spec.startsWith('.')) {
                const problem = aliasProblem(module, spec, {
                    inTest: f.isTest,
                    inModuleFile: f.inner === `${module}.module.ts`
                });
                if (problem) out.push(finding('alias-import', f, n, problem));
                else if (!f.isTest && isRuntimeAliasImportCall(n, spec))
                    out.push(
                        finding(
                            'alias-import',
                            f,
                            n,
                            `${spec}: a runtime import() does not see the alias hook in polyfills.ts (require only); use a static import`
                        )
                    );
                return;
            }
            const target = path.posix.join(path.posix.dirname(f.inner), spec);
            if (target.startsWith('..'))
                out.push(
                    finding(
                        'no-relative-escape',
                        f,
                        n,
                        `${spec}: use @platform/<area> or @modules/<m>/public`
                    )
                );
        });
    }
    return out;
}

/** R16: `import * as X` only for Node built-ins and type-only imports. */
export function namespaceImports(files: readonly ModuleFile[]): CleanFinding[] {
    const out: CleanFinding[] = [];
    for (const f of files) {
        for (const s of f.source.statements) {
            if (!ts.isImportDeclaration(s) || !s.importClause) continue;
            const bindings = s.importClause.namedBindings;
            if (!bindings || !ts.isNamespaceImport(bindings)) continue;
            if (s.importClause.isTypeOnly) continue;
            const spec = (s.moduleSpecifier as ts.StringLiteral).text;
            if (spec.startsWith('node:') || BUILTINS.has(spec)) continue;
            out.push(finding('no-namespace-import', f, s, spec));
        }
    }
    return out;
}
