import * as fs from 'node:fs';
import * as path from 'node:path';

import ts from 'typescript';

import {
    type CleanFinding,
    classesOf,
    finding,
    type ModuleFile,
    moduleDir,
    production,
    visit
} from './common';

/** R5: the folders of a module and the sub-folders each one may hold; null = any sub-folder. */
export const R5_LAYOUT: Readonly<Record<string, readonly string[] | null>> = {
    api: ['controllers', 'rpc', 'permissions', 'dto'],
    application: ['services', 'workers', 'utils', 'types'],
    ports: [],
    adapters: null,
    public: null,
    test: null
};

export function layoutProblem(
    module: string,
    inner: string
): string | undefined {
    const parts = inner.split('/');
    if (parts.length === 1) {
        return parts[0] === `${module}.module.ts` || parts[0] === 'README.md'
            ? undefined
            : 'loose file at the module root';
    }
    const allowed = R5_LAYOUT[parts[0]];
    if (allowed === undefined)
        return `folder ${parts[0]}/ is not in the layout`;
    if (allowed === null) return undefined;
    if (parts.length === 2)
        return allowed.length === 0
            ? undefined
            : `loose file in ${parts[0]}/; use ${allowed.join(', ')}`;
    return allowed.includes(parts[1])
        ? undefined
        : `${parts[0]}/${parts[1]}/ is not in the layout`;
}

export function moduleLayout(
    module: string,
    files: readonly ModuleFile[]
): CleanFinding[] {
    return files.flatMap((f) => {
        const problem = layoutProblem(module, f.inner);
        return problem
            ? [{rule: 'module-layout', file: f.file, line: 1, text: problem}]
            : [];
    });
}

export function noComponentBase(files: readonly ModuleFile[]): CleanFinding[] {
    const out: CleanFinding[] = [];
    for (const f of production(files)) {
        visit(f.source, (n) => {
            if (
                ts.isImportSpecifier(n) &&
                (n.propertyName ?? n.name).text === 'Component'
            )
                out.push(finding('no-component-base', f, n, 'Component'));
            if (
                ts.isDecorator(n) &&
                /^Component\./.test(n.expression.getText(f.source))
            )
                out.push(
                    finding(
                        'no-component-base',
                        f,
                        n,
                        n.expression.getText(f.source)
                    )
                );
        });
    }
    return out;
}

export function portsAndAdapters(files: readonly ModuleFile[]): CleanFinding[] {
    const out: CleanFinding[] = [];
    for (const f of production(files)) {
        if (/\.slot\.ts$/.test(f.inner))
            out.push(finding('no-slot-or-wiring', f, 0, 'slot file'));
        visit(f.source, (n) => {
            if (
                ts.isImportDeclaration(n) &&
                ts.isStringLiteral(n.moduleSpecifier) &&
                /(^|\/)wiring(\/|\.|$)|\.slot$/.test(n.moduleSpecifier.text)
            )
                out.push(
                    finding('no-slot-or-wiring', f, n, n.moduleSpecifier.text)
                );
            if (
                ts.isCallExpression(n) &&
                n.expression.getText(f.source) === 'Inject' &&
                n.arguments[0] &&
                ts.isStringLiteralLike(n.arguments[0])
            )
                out.push(finding('no-string-token', f, n, n.getText(f.source)));
            if (
                ts.isPropertyAssignment(n) &&
                n.name.getText(f.source) === 'provide' &&
                ts.isStringLiteralLike(n.initializer)
            )
                out.push(finding('no-string-token', f, n, n.getText(f.source)));
        });
        if (f.inner.startsWith('adapters/'))
            for (const c of classesOf(f.source))
                if (
                    !(c.heritageClauses ?? []).some(
                        (h) => h.token === ts.SyntaxKind.ImplementsKeyword
                    )
                )
                    out.push(
                        finding(
                            'adapter-implements',
                            f,
                            c,
                            c.name?.text ?? 'class'
                        )
                    );
    }
    return out;
}

const README_SECTIONS: readonly [string, RegExp][] = [
    ['Purpose', /^#+\s*purpose/im],
    ['Contents', /^#+\s*contents/im],
    ['Allowed dependencies', /^#+\s*allowed dependencies/im]
];

export function readmeSections(root: string, module: string): CleanFinding[] {
    const file = `${moduleDir(module)}/README.md`;
    const abs = path.join(root, file);
    const text = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : '';
    return readmeProblems(text).map((text2) => ({
        rule: 'readme-sections',
        file,
        line: 1,
        text: text2
    }));
}

export function readmeProblems(text: string): string[] {
    if (text.trim() === '') return ['README.md is missing or empty'];
    return README_SECTIONS.filter(([, re]) => !re.test(text)).map(
        ([name]) => `missing heading: ${name}`
    );
}

const MIRROR_EXEMPT = /^test\/(integration|fakes|support)\//;

export function testPathMirrors(
    root: string,
    module: string,
    files: readonly ModuleFile[]
): CleanFinding[] {
    const out: CleanFinding[] = [];
    for (const f of files) {
        if (!f.isTest || MIRROR_EXEMPT.test(f.inner)) continue;
        if (!/\.spec\.ts$/.test(f.inner)) continue;
        const wanted = f.inner
            .replace(/^test\//, '')
            .replace(/\.spec\.ts$/, '.ts');
        if (!fs.existsSync(path.join(root, moduleDir(module), wanted)))
            out.push({
                rule: 'test-path-mirrors',
                file: f.file,
                line: 1,
                text: `no source file ${wanted}`
            });
    }
    return out;
}
