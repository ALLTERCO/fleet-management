import ts from 'typescript';

import {
    type CleanFinding,
    classesOf,
    finding,
    hasExport,
    type ModuleFile,
    pascal,
    production
} from './common';

function isLiteral(expr: ts.Expression): boolean {
    if (
        ts.isParenthesizedExpression(expr) ||
        ts.isAsExpression(expr) ||
        ts.isSatisfiesExpression(expr) ||
        ts.isNonNullExpression(expr)
    )
        return isLiteral(expr.expression);
    if (ts.isPrefixUnaryExpression(expr)) return isLiteral(expr.operand);
    if (
        ts.isStringLiteralLike(expr) ||
        ts.isNumericLiteral(expr) ||
        ts.isRegularExpressionLiteral(expr) ||
        expr.kind === ts.SyntaxKind.TrueKeyword ||
        expr.kind === ts.SyntaxKind.FalseKeyword ||
        expr.kind === ts.SyntaxKind.NullKeyword
    )
        return true;
    if (ts.isArrayLiteralExpression(expr))
        return expr.elements.every(isLiteral);
    if (ts.isObjectLiteralExpression(expr))
        return expr.properties.every(
            (p) => ts.isPropertyAssignment(p) && isLiteral(p.initializer)
        );
    return false;
}

function topLevelState(f: ModuleFile, strictConst: boolean): CleanFinding[] {
    const out: CleanFinding[] = [];
    for (const s of f.source.statements) {
        if (ts.isFunctionDeclaration(s))
            out.push(
                finding(
                    'class-file-one-thing',
                    f,
                    s,
                    `top-level function ${s.name?.text ?? ''}`
                )
            );
        if (!ts.isVariableStatement(s)) continue;
        const isConst = (s.declarationList.flags & ts.NodeFlags.Const) !== 0;
        if (!isConst)
            out.push(
                finding('class-file-one-thing', f, s, 'top-level let or var')
            );
        else if (strictConst)
            for (const d of s.declarationList.declarations)
                if (!d.initializer || !isLiteral(d.initializer))
                    out.push(
                        finding(
                            'class-file-one-thing',
                            f,
                            d,
                            `top-level const ${d.name.getText(f.source)} is not a literal`
                        )
                    );
    }
    return out;
}

const IO_MODULES =
    /^(node:)?(fs|fs\/promises|child_process|net|http|https|http2|dgram|dns|tls|worker_threads)$|^(pg|ioredis|redis|ws|axios|undici|node-fetch|@nestjs\/.*)$/;

function isHelper(s: ts.Statement): boolean {
    if (ts.isFunctionDeclaration(s)) return true;
    return (
        ts.isVariableStatement(s) &&
        s.declarationList.declarations.some(
            (d) =>
                d.initializer !== undefined &&
                (ts.isArrowFunction(d.initializer) ||
                    ts.isFunctionExpression(d.initializer))
        )
    );
}

/** R3: utils/<topic>.utils.ts, no I/O imports, no top-level let or var. */
function utilsShape(f: ModuleFile): CleanFinding[] {
    const out: CleanFinding[] = [];
    const base = f.inner.split('/').pop() ?? f.inner;
    if (!/\.utils\.ts$/.test(base))
        out.push(
            finding(
                'utils-file-pure-shape',
                f,
                0,
                `${base} is not <topic>.utils.ts`
            )
        );
    for (const s of f.source.statements) {
        if (
            ts.isVariableStatement(s) &&
            (s.declarationList.flags & ts.NodeFlags.Const) === 0
        )
            out.push(
                finding(
                    'utils-file-pure-shape',
                    f,
                    s,
                    'top-level let or var in utils'
                )
            );
        if (
            ts.isImportDeclaration(s) &&
            !s.importClause?.isTypeOnly &&
            ts.isStringLiteral(s.moduleSpecifier) &&
            IO_MODULES.test(s.moduleSpecifier.text)
        )
            out.push(
                finding(
                    'utils-file-pure-shape',
                    f,
                    s,
                    `I/O import ${s.moduleSpecifier.text} in utils`
                )
            );
    }
    return out;
}

/** R3: a class file exports one class and nothing else; helpers live only in pure utils files. */
export function oneThing(files: readonly ModuleFile[]): CleanFinding[] {
    const out: CleanFinding[] = [];
    for (const f of production(files)) {
        if (
            /^((application\/)?types|ports)\//.test(f.inner) ||
            /\.module\.ts$/.test(f.inner)
        )
            continue;
        const classes = classesOf(f.source);
        if (classes.length > 0) {
            out.push(...topLevelState(f, true));
            const exported = f.source.statements.filter(
                (s) =>
                    hasExport(s) ||
                    ts.isExportDeclaration(s) ||
                    ts.isExportAssignment(s)
            );
            const extra = exported.filter((s) => !ts.isClassDeclaration(s));
            for (const s of extra)
                out.push(
                    finding(
                        'class-file-one-thing',
                        f,
                        s,
                        'class file exports more than the class'
                    )
                );
            if (classes.length > 1)
                out.push(
                    finding(
                        'class-file-one-thing',
                        f,
                        classes[1],
                        'more than one class'
                    )
                );
        } else if (f.inner.includes('utils/')) {
            out.push(...utilsShape(f));
        } else if (!/^public\//.test(f.inner)) {
            for (const s of f.source.statements)
                if (isHelper(s))
                    out.push(
                        finding(
                            'helper-outside-utils',
                            f,
                            s,
                            'top-level helper outside utils/<topic>.utils.ts'
                        )
                    );
        }
    }
    return out;
}

const STYLE = /^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)*\.ts$/;

/** R13: one camelCase file style; file name = class name in camelCase + role suffix. */
export function fileNames(files: readonly ModuleFile[]): CleanFinding[] {
    const out: CleanFinding[] = [];
    for (const f of files) {
        const base = f.inner.split('/').pop() ?? f.inner;
        if (!STYLE.test(base)) out.push(finding('file-name-style', f, 0, base));
        if (f.isTest) continue;
        const cls = classesOf(f.source).find(hasExport);
        if (!cls?.name) continue;
        const parts = base.replace(/\.ts$/, '').split('.');
        const expected = parts.map(pascal).join('');
        if (cls.name.text !== expected)
            out.push(
                finding(
                    'file-name-class-name',
                    f,
                    cls,
                    `${base} holds ${cls.name.text}, expected ${expected}`
                )
            );
    }
    return out;
}

/** R14: no index.ts and no re-export-only file outside public/. */
export function noBarrels(files: readonly ModuleFile[]): CleanFinding[] {
    const out: CleanFinding[] = [];
    for (const f of production(files)) {
        if (/(^|\/)index\.ts$/.test(f.inner))
            out.push(finding('no-barrel', f, 0, 'index.ts'));
        if (f.inner.startsWith('public/')) continue;
        const st = f.source.statements;
        if (
            st.length > 0 &&
            st.every(
                (s) =>
                    ts.isExportDeclaration(s) && s.moduleSpecifier !== undefined
            )
        )
            out.push(finding('no-barrel', f, 0, 're-export-only file'));
    }
    return out;
}
