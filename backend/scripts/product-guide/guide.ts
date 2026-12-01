import {execFileSync} from 'node:child_process';
import {existsSync, readdirSync, readFileSync} from 'node:fs';
import path from 'node:path';

export const GUIDE_DIR = 'docs/public/product-guide';
export const PUBLIC_MARKER = '<!-- audience: public -->';

const REVIEW_STATES = ['workflowTest', 'release', 'editorialReview'] as const;
const PRIVATE_PREFIXES = ['docs/internal/', 'report/', '.claude/'];

export interface GuidePage {
    file: string;
    nav: string;
    owner?: string;
    sources: string[];
    sourceReview?: {date: string; revision: string};
    workflowTest?: unknown;
    release?: unknown;
    editorialReview?: unknown;
}

export interface GuideManifest {
    title: string;
    owner: string;
    pages: GuidePage[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function readManifest(repository: string): GuideManifest {
    const raw: unknown = JSON.parse(
        readFileSync(path.join(repository, GUIDE_DIR, 'guide.json'), 'utf8')
    );
    if (!isRecord(raw) || !Array.isArray(raw.pages)) {
        throw new Error('guide.json must be an object with a pages array');
    }
    return raw as unknown as GuideManifest;
}

// GitHub-style heading anchor: lower case, punctuation dropped, spaces to dashes.
export function headingSlug(text: string): string {
    return text
        .trim()
        .toLowerCase()
        .replace(/`/g, '')
        .replace(/[^\p{L}\p{N} _-]/gu, '')
        .replace(/ /g, '-');
}

function stripFencedCode(markdown: string): string {
    return markdown.replace(/^```[\s\S]*?^```/gm, '');
}

export function headingAnchors(markdown: string): Set<string> {
    const anchors = new Set<string>();
    for (const match of stripFencedCode(markdown).matchAll(
        /^#{1,6} +(.+?) *#* *$/gm
    )) {
        anchors.add(headingSlug(match[1]));
    }
    return anchors;
}

interface Link {
    target: string;
    image: boolean;
    text: string;
}

export function markdownLinks(markdown: string): Link[] {
    const links: Link[] = [];
    for (const match of stripFencedCode(markdown).matchAll(
        /(!?)\[([^\]]*)\]\(([^)\s]+)\)/g
    )) {
        links.push({image: match[1] === '!', text: match[2], target: match[3]});
    }
    return links;
}

function isExternal(target: string): boolean {
    return /^[a-z][a-z0-9+.-]*:/i.test(target);
}

function checkLinks(
    repository: string,
    file: string,
    markdown: string,
    anchorsOf: (repoPath: string) => Set<string> | null
): string[] {
    const problems: string[] = [];
    for (const link of markdownLinks(markdown)) {
        if (link.image && link.text.trim().length === 0) {
            problems.push(
                `${file}: image ${link.target} has no text alternative`
            );
        }
        if (isExternal(link.target)) continue;
        const [targetPath, anchor] = link.target.split('#', 2);
        const resolved = targetPath
            ? path.posix.normalize(
                  path.posix.join(path.posix.dirname(file), targetPath)
              )
            : file;
        if (resolved.startsWith('../')) {
            problems.push(`${file}: ${link.target} leaves the repository`);
            continue;
        }
        if (PRIVATE_PREFIXES.some((prefix) => resolved.startsWith(prefix))) {
            problems.push(`${file}: ${link.target} points at private content`);
            continue;
        }
        if (!existsSync(path.join(repository, resolved))) {
            problems.push(`${file}: ${link.target} does not exist`);
            continue;
        }
        if (anchor && resolved.endsWith('.md')) {
            const anchors = anchorsOf(resolved);
            if (anchors && !anchors.has(anchor)) {
                problems.push(`${file}: ${link.target} has no such heading`);
            }
        }
    }
    return problems;
}

function checkPage(
    repository: string,
    page: GuidePage,
    markdown: string
): string[] {
    const file = `${GUIDE_DIR}/${page.file}`;
    const problems: string[] = [];
    if (markdown.split('\n', 1)[0] !== PUBLIC_MARKER) {
        problems.push(`${file}: first line must be ${PUBLIC_MARKER}`);
    }
    if (markdown.includes('—')) {
        problems.push(`${file}: contains an em-dash`);
    }
    if (typeof page.nav !== 'string' || page.nav.trim().length === 0) {
        problems.push(`${file}: missing nav title`);
    }
    for (const source of page.sources ?? []) {
        if (!existsSync(path.join(repository, source))) {
            problems.push(`${file}: source ${source} does not exist`);
        }
    }
    if (page.sources?.length) {
        const review = page.sourceReview;
        if (
            !review ||
            !/^\d{4}-\d{2}-\d{2}$/.test(review.date) ||
            !/^[0-9a-f]{40}$/.test(review.revision)
        ) {
            problems.push(
                `${file}: sourced page needs sourceReview date and revision`
            );
        }
    }
    // A state is evidence someone recorded, never derived from another state.
    for (const state of REVIEW_STATES) {
        const value = page[state];
        if (value !== null && value !== undefined && !isRecord(value)) {
            problems.push(
                `${file}: ${state} must be null or an evidence record`
            );
        }
    }
    return problems;
}

export function checkGuide(repository: string): string[] {
    const manifest = readManifest(repository);
    const problems: string[] = [];
    const guideDir = path.join(repository, GUIDE_DIR);
    const listed = new Set(manifest.pages.map((page) => page.file));
    for (const file of readdirSync(guideDir).filter((f) => f.endsWith('.md'))) {
        if (!listed.has(file)) {
            problems.push(`${GUIDE_DIR}/${file}: not listed in guide.json`);
        }
    }
    const anchorCache = new Map<string, Set<string> | null>();
    const anchorsOf = (repoPath: string): Set<string> | null => {
        if (!anchorCache.has(repoPath)) {
            const full = path.join(repository, repoPath);
            anchorCache.set(
                repoPath,
                existsSync(full)
                    ? headingAnchors(readFileSync(full, 'utf8'))
                    : null
            );
        }
        return anchorCache.get(repoPath) ?? null;
    };
    for (const page of manifest.pages) {
        const full = path.join(guideDir, page.file);
        if (!existsSync(full)) {
            problems.push(`${GUIDE_DIR}/${page.file}: listed but missing`);
            continue;
        }
        const markdown = readFileSync(full, 'utf8');
        problems.push(...checkPage(repository, page, markdown));
        problems.push(
            ...checkLinks(
                repository,
                `${GUIDE_DIR}/${page.file}`,
                markdown,
                anchorsOf
            )
        );
    }
    return problems;
}

export interface SourceDrift {
    file: string;
    changed: string[];
}

// Sources changed since each page's reviewed revision, working tree included.
// Only listed sources are compared; shared or transitive code is not followed.
export function sourceDrift(repository: string): SourceDrift[] | null {
    const manifest = readManifest(repository);
    const drift: SourceDrift[] = [];
    for (const page of manifest.pages) {
        const revision = page.sourceReview?.revision;
        if (!revision || !page.sources?.length) continue;
        let output: string;
        try {
            output = execFileSync(
                'git',
                ['diff', '--name-only', revision, '--', ...page.sources],
                {
                    cwd: repository,
                    encoding: 'utf8',
                    stdio: ['ignore', 'pipe', 'ignore']
                }
            );
        } catch {
            // No history (for example the public export): drift is unknown.
            return null;
        }
        const changed = output.split('\n').filter(Boolean);
        if (changed.length) drift.push({file: page.file, changed});
    }
    return drift;
}

export function gate(repository: string): {
    gate: string;
    passed: boolean;
    message: string;
} {
    const problems = checkGuide(repository);
    if (problems.length) {
        return {
            gate: 'product-guide',
            passed: false,
            message: problems.join('; ')
        };
    }
    const drift = sourceDrift(repository);
    const review =
        drift === null
            ? 'source drift not checked (no Git history)'
            : drift.length === 0
              ? 'no reviewed source changed'
              : `review needed: ${drift.map((d) => `${d.file} (${d.changed.length} changed source files)`).join(', ')}`;
    return {
        gate: 'product-guide',
        passed: true,
        message: `links, markers and metadata valid; ${review}`
    };
}
