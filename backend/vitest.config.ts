import {createRequire, isBuiltin} from 'node:module';

import swc from 'unplugin-swc';
import {defineConfig, type Plugin} from 'vitest/config';
import {BaseSequencer, type TestSpecification} from 'vitest/node';

// node:test has no default timeout; 0 turns Vitest's 5 s and 10 s defaults off.
const NO_TIMEOUT = 0;

// node:test resolved packages through require(); dual packages (ws, nodemailer) then give tests and src one copy.
const requireResolution: Plugin = {
    name: 'fleet-require-resolution',
    enforce: 'pre',
    resolveId(source, importer) {
        if (
            !importer ||
            importer.includes('/node_modules/') ||
            /^[./\0]|^[a-z]+:/i.test(source) ||
            isBuiltin(source) ||
            /^(vitest|@vitest\/|vite)(\/|$)/.test(source)
        )
            return null;
        try {
            return createRequire(importer).resolve(source);
        } catch {
            return null;
        }
    }
};

// Integration files share one database; node:test runs them one at a time in path order.
export class PathOrderSequencer extends BaseSequencer {
    async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
        const integration = files.filter(
            (file) => file.project.name === 'integration'
        );
        if (integration.length === 0) return super.sort(files);
        const others = files.filter(
            (file) => file.project.name !== 'integration'
        );
        const inPathOrder = [...integration].sort((a, b) =>
            a.moduleId < b.moduleId ? -1 : a.moduleId > b.moduleId ? 1 : 0
        );
        return [
            ...(others.length > 0 ? await super.sort(others) : []),
            ...inPathOrder
        ];
    }
}

const shared = {
    pool: 'forks',
    // node --test sets this in its child processes; src reads it to know it runs under tests.
    env: {NODE_TEST_CONTEXT: 'child-v8'},
    // Log helpers watch process.stdout/stderr writes, as under node:test.
    disableConsoleIntercept: true,
    isolate: true,
    setupFiles: [
        './src/polyfills.ts',
        './test/_runtimeMetadataEnv.ts',
        './test/_vitestUnexpectedLogs.ts',
        './test/_identityAccessPortsDefault.ts',
        './test/_deviceConnectionDevicesPort.ts',
        './test/_stage3SlotDefaults.ts'
    ],
    testTimeout: NO_TIMEOUT,
    hookTimeout: NO_TIMEOUT
} as const;

// The same aliases as tsconfig.json paths; polyfills.ts gives them to Node at run time.
const SOURCE_ROOT = `${__dirname}/src/`;

export default defineConfig({
    oxc: false,
    resolve: {
        alias: [
            {find: /^@platform\//, replacement: `${SOURCE_ROOT}platform/`},
            {find: /^@modules\//, replacement: `${SOURCE_ROOT}modules/`},
            {find: /^@contracts\//, replacement: `${SOURCE_ROOT}types/api/`},
            {find: /^@test\//, replacement: `${__dirname}/test/`}
        ]
    },
    // SWC compiles tests and src with legacy decorators and their type metadata, as tsc does.
    plugins: [requireResolution, swc.vite()],
    test: {
        // node:test runs cleanup hooks in registration order; Vitest's default reverses them.
        // Vitest reads the sequencer from the root config only.
        sequence: {hooks: 'list', sequencer: PathOrderSequencer},
        projects: [
            {
                extends: true,
                test: {
                    ...shared,
                    name: 'unit',
                    include: ['test/**/*.spec.ts', 'src/**/test/**/*.spec.ts'],
                    exclude: [
                        'test/integration/**',
                        'src/**/*.integration.spec.ts'
                    ]
                }
            },
            {
                extends: true,
                test: {
                    ...shared,
                    name: 'integration',
                    include: [
                        'test/integration/**/*.integration.spec.ts',
                        'src/**/test/**/*.integration.spec.ts'
                    ],
                    globalSetup: ['./test/integration/_vitestGlobalSetup.ts'],
                    // The migration runner forks src/modules/migrationAttempt.ts; the child inherits this loader.
                    execArgv: ['--import', 'tsx'],
                    fileParallelism: false
                }
            }
        ]
    }
});
