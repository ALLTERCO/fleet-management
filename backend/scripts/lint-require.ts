// CI gate: backend src loads modules with static imports, not require().
// A lazy require() can load a second copy of a module in tests and hides
// circular imports; `await import()` stays allowed for code splitting.

import * as fs from 'node:fs';
import * as path from 'node:path';

import * as ts from 'typescript';

interface Violation {
    file: string;
    line: number;
    text: string;
}

const ROOTS = ['src'];
const ALLOWED = new Map([
    [
        'src/modules/integrations/application/services/plugins/worker.ts',
        'loads a user plugin from a path known only at run time'
    ]
]);

function walk(dir: string, out: string[]): void {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, {withFileTypes: true})) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
            if (e.name === 'node_modules') continue;
            // Module test folders are test code, like backend/test.
            if (e.name === 'test' && p.includes(`${path.sep}src${path.sep}`))
                continue;
            walk(p, out);
        } else if (p.endsWith('.ts') && !p.endsWith('.d.ts')) {
            out.push(p);
        }
    }
}

function audit(file: string, relPath: string, out: Violation[]): void {
    if (ALLOWED.has(relPath)) return;
    const src = fs.readFileSync(file, 'utf8');
    const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node): void => {
        if (
            ts.isCallExpression(node) &&
            ts.isIdentifier(node.expression) &&
            node.expression.text === 'require'
        ) {
            out.push({
                file: relPath,
                line:
                    sf.getLineAndCharacterOfPosition(node.getStart()).line + 1,
                text: node.getText(sf).split('\n')[0]
            });
        }
        ts.forEachChild(node, visit);
    };
    visit(sf);
}

function main(): void {
    const cwd = process.cwd();
    const files: string[] = [];
    for (const r of ROOTS) walk(path.join(cwd, r), files);
    const violations: Violation[] = [];
    for (const f of files)
        audit(f, path.relative(cwd, f).split(path.sep).join('/'), violations);
    if (violations.length === 0) {
        console.log(
            `[PASS] No require() in ${files.length} src files (${ALLOWED.size} allowed).`
        );
        return;
    }
    console.log(`[FAIL] ${violations.length} require() call(s) in src:`);
    for (const v of violations) console.log(`  ${v.file}:${v.line}: ${v.text}`);
    console.log('');
    console.log(
        'Use a static import, or `await import()` for code splitting. A runtime path that must be required goes in ALLOWED with its reason.'
    );
    process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) {
    main();
}
