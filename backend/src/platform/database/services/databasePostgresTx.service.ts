import {Injectable} from '@nestjs/common';

import * as Observability from '../../observability/Observability';
import {getLogger} from '../../shared/services/logging/logger';
import * as postgres from '../PostgresProvider';
import {dbCallSiteLabel} from './databaseDbCallTiming.service';
import {runInTransactionScope} from './databasePostgresTransactionScope.service';

interface TxHandle {
    begin(label?: string): Promise<number>;
    end(id: number, query: string): Promise<number>;
}

// Hook context passed to the transaction body. Use onCommit to schedule
// work that must NOT run until the COMMIT succeeds (cache invalidation,
// outbox enqueue, etc.). Discarded on rollback.
export interface PostgresTxContext {
    readonly txId: number;
    onCommit(cb: () => void | Promise<void>): void;
}

/** What DatabasePostgresTx offers its takers. */
export interface DatabasePostgresTxContract
    extends Pick<DatabasePostgresTx, 'run'> {}

/** Runs a body inside one database transaction. */
@Injectable()
export class DatabasePostgresTx implements DatabasePostgresTxContract {
    private readonly logger = getLogger('postgresTx');

    async run<T>(
        fn: (txId: number, ctx: PostgresTxContext) => Promise<T>
    ): Promise<T> {
        // Read before the first await, while the caller is still on the stack.
        const label = Observability.isDbCallDetailOn()
            ? dbCallSiteLabel()
            : undefined;
        const tx = (await postgres.callMethod('tx', {})) as TxHandle;
        const txId = await tx.begin(label);
        const hooks: Array<() => void | Promise<void>> = [];
        const ctx: PostgresTxContext = {
            txId,
            onCommit(cb) {
                hooks.push(cb);
            }
        };

        let committed = false;
        try {
            const result = await runInTransactionScope('main', () =>
                fn(txId, ctx)
            );
            await tx.end(txId, 'COMMIT');
            committed = true;
            await this.runCommitHooks(hooks);
            return result;
        } catch (err) {
            if (!committed) {
                try {
                    await tx.end(txId, 'ROLLBACK');
                } catch {
                    // Preserve the original error if rollback also fails.
                }
            }
            throw err;
        }
    }

    // Hooks run sequentially after a successful COMMIT. Failures cannot
    // unwind the commit, so log + count instead of propagating.
    private async runCommitHooks(
        hooks: Array<() => void | Promise<void>>
    ): Promise<void> {
        for (const hook of hooks) {
            try {
                await hook();
            } catch (err) {
                Observability.incrementCounter(
                    'postgres_tx_commit_hook_failed'
                );
                this.logger.error(
                    'post-commit hook failed: %s',
                    err instanceof Error ? err.message : String(err)
                );
            }
        }
    }
}
