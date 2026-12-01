import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';

import {micromark} from 'micromark';
import {gfm, gfmHtml} from 'micromark-extension-gfm';

import {
    GUIDE_DIR,
    type GuidePage,
    gate,
    headingSlug,
    PUBLIC_MARKER,
    readManifest
} from './guide.js';

export const OUTPUT = 'docs/generated/product-guide.html';

const ASSET_DIR = path.join(import.meta.dirname, 'assets');

function escapeHtml(text: string): string {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function decodeEntities(text: string): string {
    return text
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#x27;/g, "'")
        .replace(/&amp;/g, '&');
}

export function pageId(file: string): string {
    return `page-${file.replace(/\.md$/, '').toLowerCase()}`;
}

function headingId(file: string, html: string): string {
    const text = decodeEntities(html.replace(/<[^>]+>/g, ''));
    return `${pageId(file)}--${headingSlug(text)}`;
}

// Map a Markdown link target to the single-file page: guide pages become
// in-page anchors, other repository files stay relative to the output file.
function rewriteHref(target: string, file: string, guideFiles: Set<string>) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(target)) return target;
    const [targetPath, anchor] = target.split('#', 2);
    if (!targetPath) return `#${pageId(file)}--${anchor}`;
    const resolved = path.posix.normalize(
        path.posix.join(GUIDE_DIR, path.posix.dirname(file), targetPath)
    );
    const guideFile = path.posix.relative(GUIDE_DIR, resolved);
    if (guideFiles.has(guideFile)) {
        return anchor
            ? `#${pageId(guideFile)}--${anchor}`
            : `#${pageId(guideFile)}`;
    }
    const relative = path.posix.relative(path.posix.dirname(OUTPUT), resolved);
    return anchor ? `${relative}#${anchor}` : relative;
}

function inlineImage(repository: string, file: string, src: string): string {
    if (/^[a-z][a-z0-9+.-]*:/i.test(src)) return src;
    const full = path.join(repository, GUIDE_DIR, path.dirname(file), src);
    const type = src.endsWith('.svg') ? 'image/svg+xml' : 'image/png';
    return `data:${type};base64,${readFileSync(full).toString('base64')}`;
}

interface RenderedPage {
    page: GuidePage;
    id: string;
    title: string;
    sections: Array<{id: string; title: string}>;
    html: string;
}

function renderPage(
    repository: string,
    page: GuidePage,
    guideFiles: Set<string>
): RenderedPage {
    const source = readFileSync(
        path.join(repository, GUIDE_DIR, page.file),
        'utf8'
    );
    const body = source.startsWith(PUBLIC_MARKER)
        ? source.slice(PUBLIC_MARKER.length)
        : source;
    let html = micromark(body, {
        extensions: [gfm()],
        htmlExtensions: [gfmHtml()]
    });
    let title = page.nav;
    const sections: RenderedPage['sections'] = [];
    html = html.replace(
        /<h([1-6])>([\s\S]*?)<\/h\1>/g,
        (_match, level: string, inner: string) => {
            if (level === '1') {
                title = decodeEntities(inner.replace(/<[^>]+>/g, ''));
                return `<h1>${inner}</h1>`;
            }
            const id = headingId(page.file, inner);
            if (level === '2') {
                sections.push({
                    id,
                    title: decodeEntities(inner.replace(/<[^>]+>/g, ''))
                });
            }
            return `<h${level} id="${id}">${inner}</h${level}>`;
        }
    );
    html = html.replace(
        /<a href="([^"]*)"/g,
        (_m, href: string) =>
            `<a href="${escapeHtml(rewriteHref(decodeEntities(href), page.file, guideFiles))}"`
    );
    html = html.replace(
        /<img src="([^"]*)"/g,
        (_m, src: string) =>
            `<img src="${inlineImage(repository, page.file, decodeEntities(src))}"`
    );
    return {page, id: pageId(page.file), title, sections, html};
}

function sidebar(pages: RenderedPage[]): string {
    const items = pages
        .map(
            (p) =>
                `<li><a href="#${p.id}" data-nav="${p.id}">${escapeHtml(p.page.nav)}</a></li>`
        )
        .join('');
    return `<nav class="sidebar" aria-label="Chapters"><details open><summary>Chapters</summary><ol>${items}</ol></details></nav>`;
}

function article(p: RenderedPage, home: RenderedPage): string {
    const crumbs =
        p.id === home.id
            ? ''
            : `<nav class="crumbs" aria-label="Breadcrumb"><a href="#${home.id}">${escapeHtml(home.page.nav)}</a> <span aria-hidden="true">/</span> <span aria-current="page">${escapeHtml(p.page.nav)}</span></nav>`;
    const toc = p.sections.length
        ? `<nav class="toc" aria-label="On this page"><p class="toc-title">On this page</p><ol>${p.sections
              .map(
                  (s) =>
                      `<li><a href="#${s.id}">${escapeHtml(s.title)}</a></li>`
              )
              .join('')}</ol></nav>`
        : '';
    const review = p.page.sourceReview
        ? `<p class="review">Checked against the source on ${escapeHtml(p.page.sourceReview.date)}. Workflow test: ${p.page.workflowTest ? 'recorded' : 'not yet'}. Editorial review: ${p.page.editorialReview ? 'recorded' : 'not yet'}.</p>`
        : '';
    return `<article id="${p.id}" class="chapter" data-title="${escapeHtml(p.title)}">${crumbs}<div class="chapter-body">${toc}<div class="prose">${p.html}${review}</div></div></article>`;
}

export function renderGuide(repository: string): string {
    const manifest = readManifest(repository);
    const guideFiles = new Set(manifest.pages.map((p) => p.file));
    const pages = manifest.pages.map((page) =>
        renderPage(repository, page, guideFiles)
    );
    const css = readFileSync(path.join(ASSET_DIR, 'guide.css'), 'utf8');
    const js = readFileSync(path.join(ASSET_DIR, 'guide.js'), 'utf8');
    const title = escapeHtml(manifest.title);
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="backend/scripts/product-guide/render.ts">
<title>${title}</title>
<style>${css}</style>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="top"><a class="brand" href="#${pages[0].id}">${title}</a><div class="search"><label for="guide-search">Search the guide</label><input id="guide-search" type="search" autocomplete="off" placeholder="Search the guide"></div></header>
<div class="layout">
${sidebar(pages)}
<main id="main" tabindex="-1">
<section id="search-results" class="results" aria-live="polite" hidden></section>
${pages.map((p) => article(p, pages[0])).join('\n')}
</main>
</div>
<script>${js}</script>
</body>
</html>
`;
}

export function isCurrent(repository: string): boolean {
    const target = path.join(repository, OUTPUT);
    return (
        existsSync(target) &&
        readFileSync(target, 'utf8') === renderGuide(repository)
    );
}

// Structure, drift report and an up-to-date rendered page, for ci-gates.
export function productGuideGate(repository: string): {
    gate: string;
    passed: boolean;
    message: string;
} {
    const result = gate(repository);
    if (!result.passed || isCurrent(repository)) return result;
    return {
        ...result,
        passed: false,
        message: `${OUTPUT} is stale; run node --import tsx backend/scripts/product-guide/render.ts`
    };
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const repository = path.resolve(import.meta.dirname, '../../..');
    if (process.argv.includes('--check')) {
        const current = isCurrent(repository);
        console.log(current ? `${OUTPUT} is current.` : `${OUTPUT} is stale.`);
        process.exit(current ? 0 : 1);
    }
    writeFileSync(path.join(repository, OUTPUT), renderGuide(repository));
    console.log(`wrote ${OUTPUT}`);
}
