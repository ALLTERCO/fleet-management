import ts from 'typescript';

import {type CleanFinding, lineOf, type ModuleFile, visit} from './common';

const DIRECTIVE =
    /^\/\/\s*(biome-ignore|@ts-|eslint|istanbul|c8|#region|#endregion)|^\/\/\/\s*<reference/;
const HISTORY =
    /\b(phase|stage|slice|step)\s*\d|refactor|TARGET\.md|PROGRESS\.md|decision\s*\d|\bR\d{1,2}\b|\bformerly\b|\bpreviously\b|\bused to\b|\bno longer\b|\blegacy\b|\bmoved (from|to)\b/i;
const CODE =
    /^\s*(const|let|var|import|export|return|await|throw|if\s*\(|for\s*\(|while\s*\()\b|[;{}]\s*$|^\s*\w+(\.\w+)*\(.*\)\s*;?\s*$/;

interface Comment {
    pos: number;
    end: number;
    block: boolean;
}

function commentsOf(sf: ts.SourceFile): Comment[] {
    const seen = new Map<number, Comment>();
    const add = (ranges: ts.CommentRange[] | undefined): void => {
        for (const r of ranges ?? [])
            seen.set(r.pos, {
                pos: r.pos,
                end: r.end,
                block: r.kind === ts.SyntaxKind.MultiLineCommentTrivia
            });
    };
    const walk = (n: ts.Node): void => {
        add(ts.getLeadingCommentRanges(sf.text, n.getFullStart()));
        add(ts.getTrailingCommentRanges(sf.text, n.getEnd()));
        ts.forEachChild(n, walk);
    };
    walk(sf);
    add(ts.getLeadingCommentRanges(sf.text, sf.endOfFileToken.getFullStart()));
    return [...seen.values()].sort((a, b) => a.pos - b.pos);
}

/** R22: one line, why only; no history, phase or refactor-doc references, no commented-out code. */
export function commentStyle(files: readonly ModuleFile[]): CleanFinding[] {
    const out: CleanFinding[] = [];
    for (const f of files) {
        const comments = commentsOf(f.source);
        let previousLine = -10;
        for (const c of comments) {
            const text = f.source.text.slice(c.pos, c.end);
            const line = lineOf(f.source, c.pos);
            const add = (why: string): void => {
                out.push({
                    rule: 'comment-style',
                    file: f.file,
                    line,
                    text: why
                });
            };
            if (DIRECTIVE.test(text)) continue;
            if (c.block) {
                if (text.includes('\n')) add('multi-line comment');
                previousLine = -10;
            } else {
                if (line === previousLine + 1) add('multi-line comment');
                previousLine = line;
                const body = text.replace(/^\/\/+\s?/, '');
                if (CODE.test(body)) add('commented-out code');
            }
            if (HISTORY.test(text)) add('history or refactor reference');
        }
    }
    return out;
}

const FILLER = new Set([
    'a',
    'an',
    'the',
    'of',
    'for',
    'to',
    'and',
    'or',
    'is',
    'are',
    'in',
    'on',
    'this',
    'that',
    'with',
    'by'
]);

function words(text: string): string[] {
    return text
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w !== '' && !FILLER.has(w))
        .map((w) => (w.length > 4 ? w.replace(/(ing|ed|es|s)$/, '') : w));
}

function declaredName(n: ts.Node, sf: ts.SourceFile): string | undefined {
    if (
        ts.isClassDeclaration(n) ||
        ts.isInterfaceDeclaration(n) ||
        ts.isTypeAliasDeclaration(n) ||
        ts.isEnumDeclaration(n) ||
        ts.isFunctionDeclaration(n) ||
        ts.isMethodDeclaration(n) ||
        ts.isPropertyDeclaration(n) ||
        ts.isPropertySignature(n) ||
        ts.isMethodSignature(n)
    )
        return n.name?.getText(sf);
    if (ts.isVariableStatement(n))
        return n.declarationList.declarations[0]?.name.getText(sf);
    return undefined;
}

/** The comment text without its markers; undefined for a comment of more than one line. */
function oneLine(text: string): string | undefined {
    if (text.includes('\n')) return undefined;
    return text
        .replace(/^\/\*+\s?|\s?\*+\/$/g, '')
        .replace(/^\/\/+\s?/, '')
        .trim();
}

/** R22: a comment whose words are all in the name it sits on (one extra word allowed in a comment of up to 3 words) says nothing the name does not. */
export function commentRestatesName(
    files: readonly ModuleFile[]
): CleanFinding[] {
    const out: CleanFinding[] = [];
    for (const f of files) {
        visit(f.source, (n) => {
            const name = declaredName(n, f.source);
            if (name === undefined) return;
            const ranges = ts.getLeadingCommentRanges(
                f.source.text,
                n.getFullStart()
            );
            const last = ranges?.[ranges.length - 1];
            if (!last) return;
            const text = f.source.text.slice(last.pos, last.end);
            if (DIRECTIVE.test(text)) return;
            const body = oneLine(text);
            if (!body) return;
            const said = words(body);
            const named = new Set(words(name));
            const extra = said.filter((w) => !named.has(w)).length;
            if (
                said.length > 0 &&
                (extra === 0 || (said.length <= 3 && extra <= 1))
            )
                out.push({
                    rule: 'comment-restates-name',
                    file: f.file,
                    line: lineOf(f.source, last.pos),
                    text: `comment only restates ${name}`
                });
        });
    }
    return out;
}
