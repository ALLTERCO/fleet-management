import * as fs from 'node:fs';
import * as path from 'node:path';

import ts from 'typescript';

/** Modules the clean code rules (TARGET.md 6.11) apply to. Add a module by adding its folder name. */
export const CLEAN_CODE_SCOPE: readonly string[] = ['firmware'];

export interface CleanFinding {
    rule: string;
    file: string;
    line: number;
    text: string;
}

export interface ModuleFile {
    /** path from the backend folder, posix */
    file: string;
    /** path inside the module folder, posix */
    inner: string;
    isTest: boolean;
    source: ts.SourceFile;
}

export function moduleDir(module: string): string {
    return `src/modules/${module}`;
}

export function listTs(dir: string, out: string[] = []): string[] {
    if (!fs.existsSync(dir)) return out;
    for (const e of fs.readdirSync(dir, {withFileTypes: true})) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) listTs(p, out);
        else if (p.endsWith('.ts') && !p.endsWith('.d.ts')) out.push(p);
    }
    return out;
}

export function loadModuleFiles(root: string, module: string): ModuleFile[] {
    const base = path.join(root, moduleDir(module));
    return listTs(base)
        .sort()
        .map((abs) => {
            const inner = path.relative(base, abs).split(path.sep).join('/');
            return {
                file: `${moduleDir(module)}/${inner}`,
                inner,
                isTest: inner.startsWith('test/'),
                source: ts.createSourceFile(
                    abs,
                    fs.readFileSync(abs, 'utf8'),
                    ts.ScriptTarget.Latest,
                    true
                )
            };
        });
}

export function lineOf(sf: ts.SourceFile, node: ts.Node | number): number {
    const pos = typeof node === 'number' ? node : node.getStart(sf);
    return sf.getLineAndCharacterOfPosition(pos).line + 1;
}

export function visit(node: ts.Node, fn: (n: ts.Node) => void): void {
    fn(node);
    ts.forEachChild(node, (c) => visit(c, fn));
}

export function finding(
    rule: string,
    f: ModuleFile,
    node: ts.Node | number,
    text: string
): CleanFinding {
    return {rule, file: f.file, line: lineOf(f.source, node), text};
}

export function camel(name: string): string {
    return name.charAt(0).toLowerCase() + name.slice(1);
}

export function pascal(name: string): string {
    return name.charAt(0).toUpperCase() + name.slice(1);
}

export function hasExport(node: ts.Node): boolean {
    return (
        ts.canHaveModifiers(node) &&
        (ts.getModifiers(node) ?? []).some(
            (m) => m.kind === ts.SyntaxKind.ExportKeyword
        )
    );
}

/** Source files of the module that are production code (not under test/). */
export function production(files: readonly ModuleFile[]): ModuleFile[] {
    return files.filter((f) => !f.isTest);
}

export function classesOf(sf: ts.SourceFile): ts.ClassDeclaration[] {
    return sf.statements.filter(ts.isClassDeclaration);
}
