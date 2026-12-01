import {AsyncLocalStorage} from 'node:async_hooks';

import {Injectable} from '@nestjs/common';

import * as Observability from '../../observability/Observability';
import {getLogger} from '../../shared/services/logging/logger';
import {
    type OpenTransaction,
    type TransactionPool,
    TransactionScopeError
} from '../types/databaseTransactionScope.types';

/** What DatabaseTransactionScope offers its takers. */
export interface DatabaseTransactionScopeContract
    extends Pick<DatabaseTransactionScope, 'run' | 'assertNone'> {}

/** Tracks which pool holds an open transaction in the current async call, to refuse a second connection from it. */
@Injectable()
export class DatabaseTransactionScope
    implements DatabaseTransactionScopeContract
{
    private readonly logger = getLogger('postgresTransactionScope');
    private readonly openTransaction = new AsyncLocalStorage<OpenTransaction>();

    // Marks the body as holding a transaction on `pool`. The mark ends with the
    // body, so work the body started that finishes later is not refused.
    async run<T>(pool: TransactionPool, body: () => Promise<T>): Promise<T> {
        const transaction: OpenTransaction = {pool, open: true};
        try {
            return await this.openTransaction.run(transaction, body);
        } finally {
            transaction.open = false;
        }
    }

    // A second connection from the pool whose transaction is open can wait on
    // connections held by transactions that wait for it, so the pool locks itself.
    assertNone(pool: TransactionPool, callName: string): void {
        const transaction = this.openTransaction.getStore();
        if (!transaction?.open || transaction.pool !== pool) return;
        const error = new TransactionScopeError(pool, callName);
        Observability.incrementCounter('db_transaction_second_connection');
        // The stack names the caller that skipped the transaction.
        this.logger.error(
            'second %s-pool connection requested inside an open transaction: %s',
            pool,
            callName,
            {err: error}
        );
        throw error;
    }
}
