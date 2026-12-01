import {readFileSync, writeFileSync} from 'node:fs';

import {Client} from 'pg';

import {isCliEntry} from '../../frontend/scripts/lib/cli-entry.mjs';
import {
    captureMigrationLedgerSnapshot,
    MigrationLedgerRecoveryError,
    restoreMigrationLedgerSnapshot
} from './migrationLedgerRecovery';

async function main(): Promise<void> {
    const [mode, path] = process.argv.slice(2);
    if (
        !['snapshot', 'restore'].includes(mode) ||
        !path ||
        process.argv.length !== 4
    ) {
        throw new MigrationLedgerRecoveryError('MIGRATION_RECOVERY_ARGUMENTS');
    }
    if (!process.env.PGHOST || !process.env.PGDATABASE || !process.env.PGUSER) {
        throw new MigrationLedgerRecoveryError(
            'MIGRATION_RECOVERY_TARGET_REQUIRED'
        );
    }
    const client = new Client();
    await client.connect();
    try {
        if (mode === 'snapshot') {
            const snapshot = await captureMigrationLedgerSnapshot(client);
            writeFileSync(path, JSON.stringify(snapshot, null, 2) + '\n', {
                flag: 'wx',
                mode: 0o600
            });
            console.log(
                JSON.stringify({
                    snapshotCreated: true,
                    entries: snapshot.entries.length
                })
            );
        } else {
            const restored = await restoreMigrationLedgerSnapshot(
                client,
                JSON.parse(readFileSync(path, 'utf8'))
            );
            console.log(JSON.stringify({restoredEntries: restored}));
        }
    } finally {
        await client.end();
    }
}

if (isCliEntry(import.meta.url)) {
    main().catch((error: unknown) => {
        console.error(
            JSON.stringify({
                code:
                    error instanceof MigrationLedgerRecoveryError
                        ? error.code
                        : 'MIGRATION_RECOVERY_FAILED'
            })
        );
        process.exitCode = 1;
    });
}
