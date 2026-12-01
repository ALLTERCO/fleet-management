import {readFileSync} from 'node:fs';

import {defineConfig} from 'vitest/config';

import base from './vitest.config';

type Target = {source: string; tests: string[]};

// Stryker runs only the target's test files; projects without one are left out.
const name = process.env.MUTATION_TARGET ?? '';
const targets: Record<string, Target> = JSON.parse(
    readFileSync(`${__dirname}/test/mutation/targets.json`, 'utf8')
);
const tests = targets[name]?.tests ?? [];
const isIntegration = (file: string) =>
    file.startsWith('test/integration/') ||
    file.endsWith('.integration.spec.ts');
const testsFor = {
    unit: tests.filter((file) => !isIntegration(file)),
    integration: tests.filter(isIntegration)
};

export default defineConfig({
    ...base,
    test: {
        ...base.test,
        projects: (base.test?.projects ?? []).flatMap((project) => {
            if (typeof project !== 'object' || !('test' in project)) return [];
            const include =
                testsFor[project.test?.name as keyof typeof testsFor];
            return include?.length
                ? [{...project, test: {...project.test, include}}]
                : [];
        })
    }
});
