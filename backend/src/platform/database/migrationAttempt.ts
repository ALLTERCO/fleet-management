// One migration run per process: migration-collection keeps a single
// connection for the life of the process and closes it after the first run,
// so a retry needs a fresh process.

import {fork} from 'node:child_process';
import path from 'node:path';

import migration from 'migration-collection/lib/postgres';

// PostgreSQL lock_not_available, raised when lock_timeout expires.
const LOCK_TIMEOUT_CODE = '55P03';
const ATTEMPT_MODULE = path.join(
    __dirname,
    `migrationAttempt${path.extname(__filename)}`
);

export interface MigrationAttemptResult {
    ok: boolean;
    code?: string;
    message?: string;
}

export class MigrationAttemptError extends Error {
    constructor(
        message: string,
        readonly code?: string
    ) {
        super(message);
        this.name = 'MigrationAttemptError';
    }
}

// The library wraps the pg error; its code sits on the error or a cause.
function findErrorCode(err: unknown): string | undefined {
    for (let current: any = err, depth = 0; current && depth < 5; depth++) {
        if (typeof current.code === 'string') return current.code;
        current =
            typeof current.cause === 'function'
                ? current.cause()
                : current.cause;
    }
    return undefined;
}

export function runMigrationAttempt(
    config: Record<string, unknown>
): Promise<MigrationAttemptResult> {
    return new Promise((resolve, reject) => {
        const child = fork(ATTEMPT_MODULE, [], {
            execArgv: process.execArgv,
            stdio: 'inherit'
        });
        let result: MigrationAttemptResult | undefined;
        child.once('message', (message) => {
            result = message as MigrationAttemptResult;
        });
        child.once('error', reject);
        child.once('exit', (exitCode) => {
            if (result) resolve(result);
            else
                reject(
                    new MigrationAttemptError(
                        `Migration process exited with code ${exitCode} and no result`
                    )
                );
        });
        child.send(config);
    });
}

export async function runWithLockRetries(
    attempt: () => Promise<MigrationAttemptResult>,
    options: {
        retries: number;
        delayMs: number;
        sleep: (ms: number) => Promise<void>;
        onRetry?: (attemptNumber: number, message?: string) => void;
    }
): Promise<void> {
    for (let attemptNumber = 1; ; attemptNumber++) {
        const result = await attempt();
        if (result.ok) return;
        if (
            result.code !== LOCK_TIMEOUT_CODE ||
            attemptNumber > options.retries
        ) {
            throw new MigrationAttemptError(
                result.message ?? 'Migration failed',
                result.code
            );
        }
        options.onRetry?.(attemptNumber, result.message);
        await options.sleep(options.delayMs);
    }
}

if (require.main === module) {
    process.once('message', (config) => {
        migration(config as Parameters<typeof migration>[0]).then(
            () => process.send?.({ok: true}, () => process.exit(0)),
            (err: unknown) =>
                process.send?.(
                    {
                        ok: false,
                        code: findErrorCode(err),
                        message:
                            err instanceof Error ? err.message : String(err)
                    },
                    () => process.exit(1)
                )
        );
    });
}
