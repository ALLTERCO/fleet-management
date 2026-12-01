/**
 * src coverage under Vitest: runs the unit then the integration project with
 * NODE_V8_COVERAGE, then turns the raw V8 data into lcov with c8.
 *
 *   cd backend
 *   npm run test:coverage                                 both projects, one after the other
 *   npm run test:coverage -- --project unit               one project
 *   npm run test:coverage -- --project unit boundedQueue  extra arguments go to vitest as filters
 *
 * Output: ../report/coverage/lcov.info. The raw data (GBs, one file per test
 * process) is deleted once the report is written.
 * src runs through tsx, so Vitest's own coverage maps the wrong code; V8 data
 * of the code tsx ran plus its source maps gives the real numbers.
 * Failing tests do not stop the run; each exit code is printed.
 */
import {spawnSync} from 'node:child_process';
import {
    mkdirSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync
} from 'node:fs';
import path from 'node:path';

const BACKEND = path.resolve(__dirname, '..');
const REPORT_DIR = path.resolve(BACKEND, '../report/coverage');
const RAW_DIR = path.join(REPORT_DIR, 'v8');
const VITEST = path.join(BACKEND, 'node_modules/vitest/vitest.mjs');
const C8 = path.join(BACKEND, 'node_modules/c8/bin/c8.js');
const EXIT_ON_SIGTERM = path.join(__dirname, 'test-coverage-exit.cjs');
const PROJECTS = ['unit', 'integration'] as const;
// c8 merges every raw file in memory; a full run needs far more than Node's default heap.
const REPORT_HEAP_MB = 24_576;
const SRC_URL = `file://${path.join(BACKEND, 'src')}/`;

interface V8CoverageFile {
    result: {url: string}[];
    'source-map-cache'?: Record<string, unknown>;
}

function parseArgs(argv: string[]): {projects: string[]; filters: string[]} {
    const at = argv.indexOf('--project');
    if (at < 0) return {projects: [...PROJECTS], filters: argv};
    const project = argv[at + 1] ?? '';
    if (!(PROJECTS as readonly string[]).includes(project))
        throw new Error(`--project must be one of ${PROJECTS.join(', ')}`);
    return {
        projects: [project],
        filters: argv.filter((_, i) => i !== at && i !== at + 1)
    };
}

function runProject(project: string, filters: string[]): number {
    const result = spawnSync(
        process.execPath,
        [VITEST, 'run', '--project', project, ...filters],
        {
            cwd: BACKEND,
            stdio: 'inherit',
            env: {
                ...process.env,
                NODE_V8_COVERAGE: RAW_DIR,
                NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --require ${EXIT_ON_SIGTERM}`
            }
        }
    );
    return result.status ?? 1;
}

// Raw data covers every script V8 ran (GBs of node_modules); c8 loads it all
// into memory, so keep only src entries and their source maps first.
function keepSrcOnly(): void {
    for (const name of readdirSync(RAW_DIR)) {
        const file = path.join(RAW_DIR, name);
        const data = JSON.parse(readFileSync(file, 'utf8')) as V8CoverageFile;
        const result = data.result.filter((s) => s.url.startsWith(SRC_URL));
        if (result.length === 0) {
            rmSync(file);
            continue;
        }
        const maps = data['source-map-cache'] ?? {};
        const kept = Object.fromEntries(
            result.filter((s) => s.url in maps).map((s) => [s.url, maps[s.url]])
        );
        writeFileSync(file, JSON.stringify({result, 'source-map-cache': kept}));
    }
}

function report(): number {
    const result = spawnSync(
        process.execPath,
        [
            `--max-old-space-size=${REPORT_HEAP_MB}`,
            C8,
            'report',
            '--temp-directory',
            RAW_DIR,
            '--reporter=lcovonly',
            '--reporter=text-summary',
            '--report-dir',
            REPORT_DIR,
            '--include',
            'src/**/*.ts',
            '--exclude-after-remap'
        ],
        {cwd: BACKEND, stdio: 'inherit'}
    );
    return result.status ?? 1;
}

function main(): void {
    const {projects, filters} = parseArgs(process.argv.slice(2));
    rmSync(RAW_DIR, {recursive: true, force: true});
    mkdirSync(RAW_DIR, {recursive: true});
    const exits = projects.map((project) => ({
        project,
        exit: runProject(project, filters)
    }));
    for (const {project, exit} of exits)
        console.info(`vitest --project ${project}: exit ${exit}`);
    let reportExit: number;
    try {
        keepSrcOnly();
        reportExit = report();
    } finally {
        rmSync(RAW_DIR, {recursive: true, force: true});
    }
    console.info(
        `c8 report: exit ${reportExit}, ${path.join(REPORT_DIR, 'lcov.info')}`
    );
    process.exitCode = reportExit;
}

main();
