import ts from 'typescript';

import {
    type CleanFinding,
    classesOf,
    finding,
    hasExport,
    type ModuleFile,
    production,
    visit
} from './common';

/**
 * R4: the ports that may exist, each with the reason from the rule: the database
 * or an outside system, or a need that would make two modules depend on each
 * other. A new port needs the owner, who adds the line.
 */
export const PORT_REASONS: Readonly<Record<string, string>> = {};

const PORT_DIR = /^(public\/)?ports\//;

function isPortFile(inner: string): boolean {
    return PORT_DIR.test(inner);
}

/** R4: a port is an abstract class (its own token) or an interface plus a Symbol token. */
export function portHasToken(files: readonly ModuleFile[]): CleanFinding[] {
    const out: CleanFinding[] = [];
    for (const f of production(files)) {
        if (!isPortFile(f.inner)) continue;
        const abstractClass = classesOf(f.source).some(
            (c) =>
                hasExport(c) &&
                (ts.getModifiers(c) ?? []).some(
                    (m) => m.kind === ts.SyntaxKind.AbstractKeyword
                )
        );
        if (!abstractClass && !/Symbol\(/.test(f.source.text))
            out.push(
                finding(
                    'port-has-token',
                    f,
                    0,
                    'neither an abstract class nor a Symbol token'
                )
            );
    }
    return out;
}

/** R4: every port is in PORT_REASONS; a module that needs another module uses its facade. */
export function portNeedsReason(
    files: readonly ModuleFile[],
    reasons: Readonly<Record<string, string>> = PORT_REASONS
): CleanFinding[] {
    const out: CleanFinding[] = [];
    for (const f of production(files)) {
        if (!isPortFile(f.inner)) continue;
        for (const s of f.source.statements) {
            if (!hasExport(s)) continue;
            const named =
                ts.isClassDeclaration(s) || ts.isInterfaceDeclaration(s)
                    ? s.name?.text
                    : undefined;
            if (named !== undefined && reasons[named] === undefined)
                out.push(
                    finding(
                        'port-needs-reason',
                        f,
                        s,
                        `${named} is not a database, outside-system or loop port; use the other module's facade`
                    )
                );
        }
    }
    return out;
}

function abstractNamesOutsidePorts(
    files: readonly ModuleFile[]
): Map<string, {file: ModuleFile; node: ts.ClassDeclaration}> {
    const names = new Map<
        string,
        {file: ModuleFile; node: ts.ClassDeclaration}
    >();
    for (const f of production(files)) {
        if (isPortFile(f.inner)) continue;
        for (const c of classesOf(f.source))
            if (
                c.name &&
                (ts.getModifiers(c) ?? []).some(
                    (m) => m.kind === ts.SyntaxKind.AbstractKeyword
                )
            )
                names.set(c.name.text, {file: f, node: c});
    }
    return names;
}

/** R4: an abstract class that is not a port needs two implementations; one means use the class itself. */
export function singleImplAbstract(
    files: readonly ModuleFile[]
): CleanFinding[] {
    const abstracts = abstractNamesOutsidePorts(files);
    const implementers = new Map<string, number>();
    for (const f of production(files))
        visit(f.source, (n) => {
            if (!ts.isClassDeclaration(n)) return;
            for (const h of n.heritageClauses ?? [])
                for (const t of h.types) {
                    const name = t.expression.getText(f.source);
                    if (abstracts.has(name))
                        implementers.set(
                            name,
                            (implementers.get(name) ?? 0) + 1
                        );
                }
        });
    return [...abstracts].flatMap(([name, {file, node}]) =>
        (implementers.get(name) ?? 0) < 2
            ? [
                  finding(
                      'single-impl-abstract',
                      file,
                      node,
                      `${name} has ${implementers.get(name) ?? 0} implementation; use the class itself`
                  )
              ]
            : []
    );
}
