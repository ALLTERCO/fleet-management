// Shapes of the stored-procedure bridge: catalog rows, definitions, pool counts, the bridge itself and its error.

import type {Pool, QueryResult, QueryResultRow} from 'pg';

export type ProcedureParams = Readonly<Record<string, unknown>>;
export type TransactionAction = 'COMMIT' | 'ROLLBACK';

export interface StoredProcedureCatalogRow extends QueryResultRow {
    schema: string;
    name: string;
    argnames: string[] | null;
    argmodes: string[] | string | null;
    optargnames: string[] | null;
    optargdefaults: string | null;
}

export interface StoredProcedureDefinition {
    readonly sqlName: string;
    readonly inputNames: readonly string[];
    readonly nullableDefaultNames: ReadonlySet<string>;
}

export interface DatabasePoolStats {
    readonly total: number;
    readonly idle: number;
    readonly waiting: number;
}

export interface DatabasePoolCountSource {
    readonly totalCount: number;
    readonly idleCount: number;
    readonly waitingCount: number;
}

export type StoredProcedureBridgeErrorCode =
    | 'DB_METHOD_NOT_FOUND'
    | 'DB_REQUIRED_ARGUMENT_NOT_FOUND'
    | 'DB_TRANSACTION_NOT_FOUND'
    | 'DB_TRANSACTION_ACTION_INVALID'
    | 'DB_BRIDGE_STOPPED';

export class StoredProcedureBridgeError extends Error {
    readonly code: StoredProcedureBridgeErrorCode;
    readonly details: Readonly<Record<string, string | number>>;

    constructor(
        code: StoredProcedureBridgeErrorCode,
        details: Readonly<Record<string, string | number>> = {}
    ) {
        super(code);
        this.name = 'StoredProcedureBridgeError';
        this.code = code;
        this.details = details;
    }
}

export interface PostgresStoredProcedureBridge {
    call<T extends QueryResultRow = QueryResultRow>(
        method: string,
        params?: ProcedureParams,
        txId?: number
    ): Promise<QueryResult<T>>;
    // The label names the code that opened the transaction.
    beginTransaction(label?: string): Promise<number>;
    endTransaction(id: number, action: TransactionAction): Promise<void>;
    poolStats(): DatabasePoolStats;
    stop(): Promise<void>;
}

export interface PostgresStoredProcedureBridgeOptions {
    readonly pool: Pool;
    readonly schemas: readonly string[];
    readonly gluePrefix?: string;
    readonly onPoolError?: (error: Error) => void;
}
