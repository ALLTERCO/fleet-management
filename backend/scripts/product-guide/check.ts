import path from 'node:path';

import {checkGuide, sourceDrift} from './guide.js';

const repository = path.resolve(import.meta.dirname, '../../..');
const problems = checkGuide(repository);
for (const problem of problems) console.log(`FAIL ${problem}`);
const drift = sourceDrift(repository);
if (drift === null) {
    console.log('Source drift not checked: no Git history.');
} else {
    for (const page of drift) {
        console.log(`REVIEW ${page.file}: ${page.changed.join(', ')}`);
    }
}
console.log(
    problems.length
        ? `${problems.length} problem(s).`
        : 'Guide links, markers and metadata are valid.'
);
process.exit(problems.length ? 1 : 0);
