// Side-effect-only module, imported first by the app boot and tests: Nest reads constructor types through reflect-metadata.
import Module from 'node:module';
import path from 'node:path';

import 'reflect-metadata';

// tsc leaves `@platform/`, `@modules/` and `@contracts/` imports as written, so Node's resolver maps them to this folder (src or dist).
const SOURCE_ROOT = __dirname;
const ALIASES: readonly (readonly [string, string])[] = [
    ['@platform/', 'platform'],
    ['@modules/', 'modules'],
    ['@contracts/', 'types/api']
];
const resolver = Module as unknown as {
    _resolveFilename: (request: string, ...rest: unknown[]) => string;
};
const resolveFilename = resolver._resolveFilename;
resolver._resolveFilename = function (request, ...rest) {
    const alias = ALIASES.find(([prefix]) => request.startsWith(prefix));
    return resolveFilename.call(
        this,
        alias
            ? path.join(SOURCE_ROOT, alias[1], request.slice(alias[0].length))
            : request,
        ...rest
    );
};
