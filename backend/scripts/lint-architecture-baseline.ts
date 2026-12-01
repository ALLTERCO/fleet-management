// Regenerates the per-module convention baseline (lint-architecture/baseline/).
// Usage, in backend/: npx tsx scripts/lint-architecture-baseline.ts [--allow-grow]
// Without --allow-grow it only prunes entries that no longer occur and exits 1
// on any finding not in the baseline. --allow-grow is for enrolling a new module.

import {baselinedFindings} from './lint-architecture';
import {
    BASELINE_DIR,
    baselineOwners,
    CONVENTION_BASELINE,
    planBaseline,
    writeBaseline
} from './lint-architecture/conventionBaseline';
import {
    enrolledModules,
    enrolledPlatformModules,
    knownKey
} from './lint-architecture/moduleConventions';

function main(): void {
    const root = process.cwd();
    const allowGrow = process.argv.includes('--allow-grow');
    const current = baselinedFindings(root, {}).map(knownKey);
    const plan = planBaseline(
        current,
        CONVENTION_BASELINE,
        baselineOwners(enrolledModules(root), enrolledPlatformModules(root)),
        allowGrow
    );
    writeBaseline(BASELINE_DIR, plan);
    for (const key of plan.pruned) console.log(`pruned: ${key}`);
    for (const key of plan.added) console.log(`added: ${key}`);
    for (const key of plan.refused)
        console.log(
            `[FAIL] not in the baseline: ${key}${allowGrow ? ' (no module owns it)' : '; fix it, or pass --allow-grow only when enrolling a new module'}`
        );
    const counts = Object.entries(plan.modules).map(
        ([m, keys]) => `${m} ${keys.length}`
    );
    console.log(
        `baseline: ${counts.join(', ') || 'empty'}; pruned ${plan.pruned.length}, added ${plan.added.length}, refused ${plan.refused.length}`
    );
    if (plan.refused.length > 0) process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) {
    main();
}
