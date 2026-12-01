// Entry points for the open-transaction check; the scope lives in DatabaseTransactionScope.

import {databaseTransactionScope} from './ports/transactionScope.slot';

import type {TransactionPool} from '../types/databaseTransactionScope.types';

export {
    type TransactionPool,
    TransactionScopeError
} from '../types/databaseTransactionScope.types';

export function runInTransactionScope<T>(
    pool: TransactionPool,
    body: () => Promise<T>
): Promise<T> {
    return databaseTransactionScope().run(pool, body);
}

export function assertNoOpenTransaction(
    pool: TransactionPool,
    callName: string
): void {
    databaseTransactionScope().assertNone(pool, callName);
}
