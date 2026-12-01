import {readFileSync} from 'node:fs';

import {chooseLocalServers} from './test/integration/_localServers.ts';

// One source file per run; the target names it and its test files in test/mutation/targets.json.
const name = process.env.MUTATION_TARGET;
const targets = JSON.parse(
    readFileSync(
        new URL('./test/mutation/targets.json', import.meta.url),
        'utf8'
    )
);
if (!name || !targets[name]) {
    throw new Error(
        `Set MUTATION_TARGET to one of: ${Object.keys(targets).join(', ')}`
    );
}

// Local test databases: every worker copies this run's template (test/integration/_localServers.ts).
process.env.FM_TEST_RUN_ID ??= String(process.pid);
// Same choice as the integration setup; the workers get it as explicit settings.
const {settings, mode} = await chooseLocalServers();
console.info(`mutation servers: ${mode}`);
if (settings) {
    process.env.FM_TEST_LOCAL_PG_URL = settings.pgAdminUrl;
    process.env.FM_TEST_LOCAL_REDIS_URL = settings.redisUrl;
}

/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
    testRunner: 'vitest',
    // The target's tests come from targets.json (vitest.mutation.config.ts); related would narrow them again.
    vitest: {
        configFile: 'vitest.mutation.config.ts',
        related: false,
        pool: 'forks'
    },
    // Runs in the checkout; a sandbox copy has not been tried since tests moved to SWC.
    inPlace: true,
    // SWC never type-checks, so no @ts-nocheck headers are needed; in place, the default would edit every file.
    disableTypeChecks: false,
    mutate: [targets[name].source],
    appendPlugins: ['./test/mutation/ignoreLogText.mjs'],
    ignorers: ['log-and-error-text'],
    // Local mode gives each worker its own database copy and Redis number; containers stay at one.
    concurrency: settings ? 6 : 1,
    // One test process reused for hundreds of mutants slowed down and timed out; fresh ones did not.
    maxTestRunnerReuse: 100,
    incremental: true,
    incrementalFile: `reports/mutation/${name}.incremental.json`,
    reporters: ['clear-text', 'progress', 'html', 'json'],
    htmlReporter: {fileName: `reports/mutation/${name}.html`},
    jsonReporter: {fileName: `reports/mutation/${name}.json`},
    thresholds: {high: 80, low: 70, break: null}
};
