// Fails when a counted Biome rule has more findings than its baseline, so
// type escape hatches can only go down. `--update` records the current counts.

import {execFileSync} from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

const BACKEND_DIR = path.resolve(__dirname, '..');
const BASELINE_FILE = path.join(__dirname, 'lint-ratchet-baseline.json');
const BIOME = path.join(BACKEND_DIR, 'node_modules', '.bin', 'biome');
const RULES = ['suspicious/noExplicitAny', 'style/noNonNullAssertion'];
const FOLDERS = ['src', 'test'];

type Counts = Record<string, Record<string, number>>;

// Module test folders (src/**/test/) count as test code, like backend/test.
function folderOf(file: string): string {
    const rel = path.relative(BACKEND_DIR, file).split(path.sep).join('/');
    if (rel.startsWith('src/') && /\/test\//.test(rel)) return 'test';
    return rel.split('/')[0];
}

function measure(): Counts {
    const counts: Counts = {};
    for (const folder of FOLDERS) {
        counts[folder] = Object.fromEntries(RULES.map((rule) => [rule, 0]));
    }
    let output = '';
    try {
        output = execFileSync(
            BIOME,
            [
                'lint',
                ...FOLDERS.map((folder) => `./${folder}/`),
                '--reporter=github',
                '--max-diagnostics=none',
                ...RULES.map((rule) => `--only=${rule}`)
            ],
            {
                cwd: BACKEND_DIR,
                encoding: 'utf8',
                stdio: ['ignore', 'pipe', 'pipe'],
                maxBuffer: 64 * 1024 * 1024
            }
        );
    } catch (error) {
        // Biome exits non-zero when a rule reports an error; the findings are still printed.
        output = String((error as {stdout?: unknown}).stdout ?? '');
    }
    for (const line of output.split('\n')) {
        const match = /title=lint\/([^,]+),file=([^,]+),/.exec(line);
        if (!match) continue;
        const [, rule, file] = match;
        const folder = folderOf(file);
        if (counts[folder]?.[rule] !== undefined) counts[folder][rule] += 1;
    }
    return counts;
}

function compare(live: Counts, baseline: Counts): string[] {
    const increases: string[] = [];
    for (const folder of FOLDERS) {
        for (const rule of RULES) {
            const now = live[folder][rule];
            const allowed = baseline[folder]?.[rule] ?? 0;
            const status = now > allowed ? 'FAIL' : 'ok';
            console.log(
                `${status} ${folder} ${rule}: ${now} (baseline ${allowed})`
            );
            if (now > allowed) increases.push(`${folder} ${rule}`);
        }
    }
    return increases;
}

function main(): void {
    const live = measure();
    if (process.argv.includes('--update')) {
        fs.writeFileSync(BASELINE_FILE, `${JSON.stringify(live, null, 4)}\n`);
        console.log(
            `Baseline written to ${path.relative(BACKEND_DIR, BASELINE_FILE)}`
        );
        return;
    }
    const baseline: Counts = JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8'));
    const increases = compare(live, baseline);
    if (increases.length > 0) {
        console.error(
            `Lint ratchet: counts went up for ${increases.join(', ')}. Remove the new uses.`
        );
        process.exit(1);
    }
}

main();
