export type TransactionPool = 'main' | 'query';

export interface OpenTransaction {
    readonly pool: TransactionPool;
    open: boolean;
}

export class TransactionScopeError extends Error {
    readonly code = 'DB_TRANSACTION_SECOND_CONNECTION';
    readonly details: Readonly<{pool: TransactionPool; operation: string}>;

    constructor(pool: TransactionPool, callName: string) {
        super('DB_TRANSACTION_SECOND_CONNECTION');
        this.name = 'TransactionScopeError';
        this.details = {pool, operation: callName};
    }
}
