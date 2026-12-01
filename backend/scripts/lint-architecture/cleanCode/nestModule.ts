import ts from 'typescript';

import {type CleanFinding, finding, type ModuleFile, visit} from './common';

const LISTS = ['imports', 'providers', 'controllers', 'exports'] as const;
/** R28: a `@Module` list longer than this is a named constant. */
export const MAX_INLINE_LIST = 5;

function moduleOptions(sf: ts.SourceFile): ts.ObjectLiteralExpression[] {
    const out: ts.ObjectLiteralExpression[] = [];
    visit(sf, (n) => {
        if (
            ts.isDecorator(n) &&
            ts.isCallExpression(n.expression) &&
            n.expression.expression.getText(sf) === 'Module' &&
            n.expression.arguments[0] &&
            ts.isObjectLiteralExpression(n.expression.arguments[0])
        )
            out.push(n.expression.arguments[0]);
    });
    return out;
}

function constList(
    sf: ts.SourceFile,
    name: string
): ts.ArrayLiteralExpression | undefined {
    for (const s of sf.statements)
        if (ts.isVariableStatement(s))
            for (const d of s.declarationList.declarations)
                if (
                    d.name.getText(sf) === name &&
                    d.initializer &&
                    ts.isArrayLiteralExpression(d.initializer)
                )
                    return d.initializer;
    return undefined;
}

function importedFrom(sf: ts.SourceFile): Map<string, string> {
    const from = new Map<string, string>();
    for (const s of sf.statements)
        if (
            ts.isImportDeclaration(s) &&
            ts.isStringLiteral(s.moduleSpecifier) &&
            s.importClause?.namedBindings &&
            ts.isNamedImports(s.importClause.namedBindings)
        )
            for (const e of s.importClause.namedBindings.elements)
                from.set(e.name.text, s.moduleSpecifier.text);
    return from;
}

/** R28: more than 5 entries in imports, providers, controllers or exports of `@Module` become a const. */
export function moduleListConstant(
    files: readonly ModuleFile[]
): CleanFinding[] {
    const out: CleanFinding[] = [];
    for (const f of files) {
        if (f.isTest || !/\.module\.ts$/.test(f.inner)) continue;
        for (const options of moduleOptions(f.source))
            for (const p of options.properties) {
                if (!ts.isPropertyAssignment(p)) continue;
                const key = p.name.getText(f.source);
                if (
                    LISTS.includes(key as (typeof LISTS)[number]) &&
                    ts.isArrayLiteralExpression(p.initializer) &&
                    p.initializer.elements.length > MAX_INLINE_LIST
                )
                    out.push(
                        finding(
                            'module-list-constant',
                            f,
                            p,
                            `${key} has ${p.initializer.elements.length} entries; make it const ${key.toUpperCase()}`
                        )
                    );
            }
    }
    return out;
}

/** R27: a Nest module exports only what it imports from its own public/. */
export function moduleExportsPublicOnly(
    files: readonly ModuleFile[]
): CleanFinding[] {
    const out: CleanFinding[] = [];
    for (const f of files) {
        if (f.isTest || !/\.module\.ts$/.test(f.inner)) continue;
        const from = importedFrom(f.source);
        for (const options of moduleOptions(f.source))
            for (const p of options.properties) {
                if (
                    !ts.isPropertyAssignment(p) ||
                    p.name.getText(f.source) !== 'exports'
                )
                    continue;
                const array = ts.isArrayLiteralExpression(p.initializer)
                    ? p.initializer
                    : ts.isIdentifier(p.initializer)
                      ? constList(f.source, p.initializer.text)
                      : undefined;
                for (const e of array?.elements ?? []) {
                    const name = e.getText(f.source);
                    const spec = from.get(name);
                    if (!spec?.startsWith('./public/'))
                        out.push(
                            finding(
                                'module-exports-public-only',
                                f,
                                e,
                                `${name} is exported but does not come from public/`
                            )
                        );
                }
            }
    }
    return out;
}
