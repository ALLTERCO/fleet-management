// Reliable bundle-weight report and budget gate. Run after `vite build`.
//   node scripts/measure-bundle.mjs           report
//   node scripts/measure-bundle.mjs --check   also exit 1 over budget
// Prints the first-paint (eager) total, each budgeted page's extra JS, and,
// with --sourcemap builds, the heaviest packages per eager chunk.

import {existsSync, lstatSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {gzipSync} from 'node:zlib';

const ASSETS = 'dist/assets';
const MANIFEST = 'dist/.vite/manifest.json';

// Compressed KB. Raise a budget only with the reason in the commit message.
const BUDGET_KB = {
    firstPaint: 210,
    // JS a page loads beyond the first paint, before any dialog is opened.
    pages: {
        'src/pages/devices/index.vue': 85,
        'src/pages/organize/groups/index.vue': 70,
        'src/pages/settings/alerts/rules/index.vue': 90,
        'src/pages/dash/[id].vue': 165,
        'src/pages/dash/map/[id].vue': 35
    }
};

function firstPaintChunks() {
    const html = readFileSync('dist/index.html', 'utf8');
    const hits = [...html.matchAll(/assets\/([^"']+\.js)/g)].map((m) => m[1]);
    return [...new Set(hits)];
}

function gzKb(buf) {
    return Math.round(gzipSync(buf).length / 1024);
}

function topPackages(jsFile) {
    const mapPath = join(ASSETS, `${jsFile}.map`);
    if (!existsSync(mapPath)) return null;
    const map = JSON.parse(readFileSync(mapPath, 'utf8'));
    const bytes = {};
    (map.sources || []).forEach((src, i) => {
        const len = (map.sourcesContent?.[i] || '').length;
        const pkg = src.match(
            /node_modules\/(?:\.pnpm\/)?(@[^/]+\/[^/]+|[^/]+)/
        );
        const key = pkg ? pkg[1] : 'src/(app code)';
        bytes[key] = (bytes[key] || 0) + len;
    });
    return Object.entries(bytes)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8);
}

// Static imports a page pulls in that the entry has not loaded already.
function pageKb(manifest, entryKey, pageKey) {
    const closure = (key, seen = new Set()) => {
        if (seen.has(key)) return seen;
        seen.add(key);
        for (const next of manifest[key]?.imports ?? []) closure(next, seen);
        return seen;
    };
    const loaded = closure(entryKey);
    let bytes = 0;
    for (const key of closure(pageKey)) {
        if (loaded.has(key)) continue;
        bytes += gzipSync(
            readFileSync(join('dist', manifest[key].file))
        ).length;
    }
    return Math.round(bytes / 1024);
}

function checkPages() {
    if (!existsSync(MANIFEST)) {
        console.log(`no ${MANIFEST}; page budgets need build.manifest`);
        return [`${MANIFEST} missing`];
    }
    const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
    const entryKey = Object.keys(manifest).find((k) => manifest[k].isEntry);
    const over = [];
    console.log('── page JS beyond first paint ──');
    for (const [page, budget] of Object.entries(BUDGET_KB.pages)) {
        if (!manifest[page]) {
            over.push(`${page} not in the build`);
            continue;
        }
        const kb = pageKb(manifest, entryKey, page);
        console.log(`${`${kb}KB gz`.padStart(9)}  ${page} (budget ${budget})`);
        if (kb > budget) over.push(`${page}: ${kb} KB > ${budget} KB`);
    }
    return over;
}

function report() {
    let total = 0;
    console.log('── first-paint (eager) chunks ──');
    for (const file of firstPaintChunks()) {
        const path = join(ASSETS, file);
        if (!existsSync(path)) continue;
        const kb = gzKb(readFileSync(path));
        total += kb;
        console.log(`${`${kb}KB gz`.padStart(9)}  ${file}`);
    }
    console.log(`── FIRST-PAINT TOTAL: ${total} KB gz ──\n`);
    const over = checkPages();
    if (total > BUDGET_KB.firstPaint) {
        over.push(`first paint: ${total} KB > ${BUDGET_KB.firstPaint} KB`);
    }

    for (const file of firstPaintChunks()) {
        const top = topPackages(file);
        if (!top) continue;
        console.log(`── ${file} — heaviest sources (raw KB) ──`);
        for (const [key, len] of top) {
            console.log(`${`${Math.round(len / 1024)}KB`.padStart(8)}  ${key}`);
        }
        console.log();
    }
    return over;
}

const over = report();
// A linked dev template is bundled into the Fleet build; the budgets are for
// the shipped build, which has none.
if (
    lstatSync('src/template-active', {throwIfNoEntry: false})?.isSymbolicLink()
) {
    console.log('src/template-active is a dev link; budgets not checked');
    over.length = 0;
}
if (over.length > 0) {
    console.log(`── OVER BUDGET ──\n${over.join('\n')}`);
    if (process.argv.includes('--check')) process.exit(1);
}
