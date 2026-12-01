import {spawn, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {
    copyFileSync,
    createWriteStream,
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    renameSync,
    writeFileSync
} from 'node:fs';
import * as path from 'node:path';
import {stripVTControlCharacters} from 'node:util';

const root = path.resolve(__dirname, '../..');
const backend = path.join(root, 'backend');
const args = process.argv.slice(2);
const requested = args[0] ?? 'full,system';
const checks = requested.split(',');
const output = path.resolve(
    args[1] ??
        path.join(
            root,
            'report/mcp-recovery-events',
            new Date().toISOString().replaceAll(':', '-')
        )
);
const unitFiles = [
    'test/patActionScoping.spec.ts',
    'test/scopedAutomationCompilerInvocation.spec.ts',
    'test/devSimulationSocket.spec.ts',
    'test/apiDescribeGoldenCoverage.spec.ts',
    'test/credentialPushWorkerSystem.spec.ts',
    'test/crudEventEmissions.spec.ts',
    'test/jobClaimIdentitySql.spec.ts',
    'test/rpcOutcomeCounter.spec.ts',
    'test/scopedAutomation.spec.ts',
    'test/readEnvelope.spec.ts',
    'src/modules/audit/test/application/utils/auditBatchRow.util.spec.ts',
    'test/mcpGovernanceRegression.spec.ts',
    'test/nodeRedNodeConfigurationValidation.spec.ts',
    'test/nodeRedAutomationComponent.spec.ts',
    'test/nodeRedFlowGraph.spec.ts',
    'test/nodeRedFlowRecipe.spec.ts',
    'test/eventJournalCoverage.spec.ts',
    'test/mcpEventResources.spec.ts',
    'test/mcpRecoveryTransport.spec.ts',
    'test/jobRepository.spec.ts',
    'test/jobComponent.spec.ts',
    'test/jobWorkersControl.spec.ts',
    'test/eventJournal.spec.ts',
    'test/mcpEventStreams.spec.ts',
    'test/mcpEventTransport.spec.ts',
    'test/mcpSessions.spec.ts',
    'test/mcpHttpEndpoint.spec.ts',
    'test/mcpProtocolConformance.spec.ts',
    'test/v2HandlerRatchet.spec.ts',
    'test/mcpSystemEvalHarness.spec.ts'
];
const integrationFiles = [
    'test/integration/scopedAutomationInvocation.integration.spec.ts',
    'test/integration/scopedAutomation.integration.spec.ts',
    'test/integration/jobExtendedControl.integration.spec.ts',
    'test/integration/jobControl.integration.spec.ts',
    'test/integration/eventJournal.integration.spec.ts',
    'test/integration/mcpEventStreams.integration.spec.ts',
    'test/integration/mcpOperationReconciliation.integration.spec.ts'
];
const gates: Record<string, {cwd: string; command: string; args: string[]}> = {
    full: {cwd: root, command: 'npm', args: ['run', 'check:ci:full']},
    fast: {cwd: root, command: 'npm', args: ['run', 'check:ci']},
    typecheck: {cwd: backend, command: 'npx', args: ['tsc', '--noEmit']},
    'system-lint': {
        cwd: root,
        command: 'shellcheck',
        args: ['backend/scripts/mcp-system-smoke.sh']
    },
    'integration-all': {
        cwd: backend,
        command: 'npm',
        args: ['run', 'test:integration']
    },
    frontend: {
        cwd: path.join(root, 'frontend'),
        command: 'npm',
        args: ['test', '--', 'test/hostSdkGapGuard.test.ts']
    },
    unit: vitest('unit', unitFiles),
    integration: vitest('integration', integrationFiles),
    system: {
        cwd: root,
        command: 'bash',
        args: ['backend/scripts/mcp-system-smoke.sh']
    }
};
gates.transport = vitest('unit', [
    'test/mcpEventStreams.spec.ts',
    'test/mcpEventTransport.spec.ts',
    'test/mcpHttpEndpoint.spec.ts',
    'test/mcpProtocolConformance.spec.ts',
    'test/mcpSystemEvalHarness.spec.ts',
    'test/redisPortSelection.spec.ts'
]);
gates['event-integration'] = vitest('integration', [
    'test/integration/eventJournal.integration.spec.ts',
    'test/integration/mcpEventStreams.integration.spec.ts'
]);
gates['transport-http'] = vitest(
    'unit',
    ['test/mcpEventTransport.spec.ts'],
    ['--testTimeout=30000']
);

function vitest(
    project: 'unit' | 'integration',
    files: string[],
    extra: string[] = []
): {cwd: string; command: string; args: string[]} {
    return {
        cwd: backend,
        command: process.execPath,
        args: [
            path.join(backend, 'node_modules/vitest/vitest.mjs'),
            'run',
            '--project',
            project,
            ...extra,
            ...files
        ]
    };
}

function git(args: string[]): string {
    const result = spawnSync('git', args, {cwd: root, encoding: 'utf8'});
    if (result.status !== 0)
        throw new Error(`Cannot capture source: git ${args.join(' ')}`);
    return result.stdout;
}

function fingerprint() {
    const files = git([
        'ls-files',
        '--cached',
        '--others',
        '--exclude-standard',
        '--',
        'backend/src',
        'backend/test',
        'backend/scripts',
        'backend/db',
        'backend/package.json',
        'package.json',
        'package-lock.json',
        'scripts/ci'
    ])
        .trim()
        .split('\n')
        .filter(Boolean)
        .sort();
    const digest = createHash('sha256');
    for (const file of files) {
        digest.update(file).update('\0');
        digest.update(
            existsSync(path.join(root, file))
                ? readFileSync(path.join(root, file))
                : '<deleted>'
        );
    }
    return {
        commit: git(['rev-parse', 'HEAD']).trim(),
        sourceSha256: digest.digest('hex'),
        files: files.length,
        scope: 'backend source, tests, migrations, scripts, root dependency lock and CI scripts; system artifact identity is recorded separately'
    };
}

// Reads Vitest's default summary: " Test Files  2 failed | 5 passed (7)", " Tests  ...", " Errors  1 error".
function testCounts(log: string) {
    const plain = stripVTControlCharacters(log);
    const summary = (label: string) =>
        [...plain.matchAll(new RegExp(`^\\s*${label}\\s+(.+)$`, 'gm'))].at(
            -1
        )?.[1];
    const count = (line: string | undefined, name: string) =>
        line === undefined
            ? undefined
            : Number(line.match(new RegExp(`(\\d+) ${name}`))?.[1] ?? 0);
    const tests = summary('Tests');
    const files = summary('Test Files');
    const errors = summary('Errors');
    return {
        tests:
            tests === undefined
                ? undefined
                : Number(tests.match(/\((\d+)\)/)?.[1] ?? 0),
        passed: count(tests, 'passed'),
        failed: count(tests, 'failed'),
        skipped:
            tests === undefined
                ? undefined
                : (count(tests, 'skipped') ?? 0) + (count(tests, 'todo') ?? 0),
        failedFiles: count(files, 'failed') ?? 0,
        errors: count(errors, 'errors?') ?? 0
    };
}

async function main() {
    if (
        args.length > 2 ||
        checks.length === 0 ||
        new Set(checks).size !== checks.length ||
        checks.some((check) => !gates[check])
    ) {
        throw new Error(
            'Usage: mcp-recovery-events-verify.ts [full,system|unit,integration|selected-groups] [new-output-directory]'
        );
    }
    if (existsSync(output))
        throw new Error(
            'Output directory already exists; preserve previous evidence and select a new directory'
        );
    mkdirSync(output, {recursive: true});
    const source = fingerprint();
    const report: {
        source: ReturnType<typeof fingerprint>;
        startedAt: string;
        finishedAt?: string;
        status: string;
        sourceUnchanged?: boolean;
        comparison: string;
        systemEvidence?: unknown;
        testCounts: Record<string, ReturnType<typeof testCounts>>;
        checks: {
            name: string;
            command: string[];
            cwd: string;
            status: string;
            exitCode: number | null;
            signal: string | null;
            durationMs: number;
            log: string;
        }[];
    } = {
        source,
        startedAt: new Date().toISOString(),
        status: 'running',
        comparison: 'deterministic checks; system defaults to same-build A/A',
        checks: [],
        testCounts: {}
    };
    function save() {
        const temporary = path.join(output, 'verification.json.tmp');
        writeFileSync(temporary, `${JSON.stringify(report, null, 2)}\n`);
        renameSync(temporary, path.join(output, 'verification.json'));
    }
    save();
    for (const name of checks) {
        const gate = gates[name];
        const started = Date.now();
        const log = path.join(output, `${name}.log`);
        process.stdout.write(`Starting ${name}; log: ${log}\n`);
        const stream = createWriteStream(log, {flags: 'wx'});
        const result = await new Promise<{
            exitCode: number | null;
            signal: string | null;
        }>((resolve) => {
            const child = spawn(gate.command, gate.args, {
                cwd: gate.cwd,
                env: {
                    ...process.env,
                    NODE_BIN: process.execPath,
                    MCP_SYSTEM_REPORT_DIR: path.join(output, 'system')
                },
                stdio: ['ignore', 'pipe', 'pipe']
            });
            child.stdout.pipe(stream, {end: false});
            child.stderr.pipe(stream, {end: false});
            child.on('error', (error) => {
                stream.write(`${error.name}: ${error.message}\n`);
            });
            child.on('close', (exitCode, signal) =>
                stream.end(() => resolve({exitCode, signal}))
            );
        });
        let passed = result.exitCode === 0;
        if (
            [
                'unit',
                'integration',
                'transport',
                'event-integration',
                'transport-http'
            ].includes(name)
        ) {
            const counts = testCounts(readFileSync(log, 'utf8'));
            report.testCounts[name] = counts;
            passed =
                passed &&
                (counts.tests ?? 0) > 0 &&
                counts.failed === 0 &&
                counts.skipped === 0 &&
                counts.failedFiles === 0 &&
                counts.errors === 0;
        }
        if (name === 'system') {
            const evidencePath = path.join(
                output,
                'system/docker-mcp-system-results.json'
            );
            if (existsSync(evidencePath)) {
                const evidence = JSON.parse(readFileSync(evidencePath, 'utf8'));
                report.systemEvidence = evidence;
                passed = passed && evidence.status === 'passed';
            } else passed = false;
        }
        report.checks.push({
            name,
            command: [gate.command, ...gate.args],
            cwd: gate.cwd,
            status: passed ? 'passed' : 'failed',
            ...result,
            durationMs: Date.now() - started,
            log
        });
        if (name === 'full') {
            const ci = path.join(root, 'report/local-ci');
            const archive = path.join(output, 'ci');
            mkdirSync(archive, {recursive: true});
            if (existsSync(ci))
                for (const file of readdirSync(ci).filter((name) =>
                    name.endsWith('.log')
                )) {
                    copyFileSync(path.join(ci, file), path.join(archive, file));
                    if (
                        file === 'backend-unit.log' ||
                        file === 'backend-integration.log'
                    ) {
                        report.testCounts[file] = testCounts(
                            readFileSync(path.join(archive, file), 'utf8')
                        );
                    }
                }
        }
        save();
        process.stdout.write(`${name}: ${report.checks.at(-1)?.status}\n`);
    }
    report.sourceUnchanged = fingerprint().sourceSha256 === source.sourceSha256;
    report.status =
        report.sourceUnchanged &&
        report.checks.every((check) => check.status === 'passed')
            ? 'passed'
            : 'failed';
    report.finishedAt = new Date().toISOString();
    save();
    process.stdout.write(
        `Result: ${report.status}; ${path.join(output, 'verification.json')}\n`
    );
    if (report.status !== 'passed') process.exitCode = 1;
}

main().catch((error: unknown) => {
    process.stderr.write(
        `${error instanceof Error ? error.message : String(error)}\n`
    );
    process.exitCode = 1;
});
