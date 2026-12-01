import {Injectable} from '@nestjs/common';

import {
    finishDbCall,
    isDbCallDetailOn,
    startDbCall,
    timeDbCall
} from '../../observability/Observability';
import {
    type PostgresStoredProcedureBridge,
    type PostgresStoredProcedureBridgeOptions,
    type ProcedureParams,
    StoredProcedureBridgeError,
    type StoredProcedureDefinition,
    type TransactionAction
} from '../types/databaseStoredProcedureBridge.types';
import {
    assertActive,
    bindStoredProcedureArguments,
    buildStoredProcedureSql,
    discoverProcedures,
    readDatabasePoolStats
} from '../utils/databaseStoredProcedureBinding.util';
import {
    type DbCallTiming,
    markDbCall,
    runWithDbCallTiming,
    sendDbQuery
} from './databaseDbCallTiming.service';
import {assertNoOpenTransaction} from './databasePostgresTransactionScope.service';

import type {Pool, PoolClient, QueryResult, QueryResultRow} from 'pg';

/** What one running bridge keeps: its open transactions and whether it was stopped. */
interface BridgeState {
    readonly pool: Pool;
    readonly procedures: ReadonlyMap<string, StoredProcedureDefinition>;
    readonly transactions: Map<number, PoolClient>;
    // A transaction's timing ends when its connection goes back to the pool.
    readonly timings: Map<number, DbCallTiming>;
    readonly pending: Set<Promise<number>>;
    nextTransactionId: number;
    stopped: boolean;
}

/** What StoredProcedureBridgeFactory offers its takers. */
export interface StoredProcedureBridgeFactoryContract
    extends Pick<StoredProcedureBridgeFactory, 'create'> {}

/** Builds the bridge that calls stored procedures and runs their transactions on a pool. */
@Injectable()
export class StoredProcedureBridgeFactory
    implements StoredProcedureBridgeFactoryContract
{
    public async create(
        options: PostgresStoredProcedureBridgeOptions
    ): Promise<PostgresStoredProcedureBridge> {
        const pool = options.pool;
        if (options.onPoolError) pool.on('error', options.onPoolError);
        const state: BridgeState = {
            pool,
            procedures: await discoverProcedures(
                pool,
                options.schemas,
                options.gluePrefix ?? '.'
            ),
            transactions: new Map(),
            timings: new Map(),
            pending: new Set(),
            nextTransactionId: 0,
            stopped: false
        };
        return {
            call: <T extends QueryResultRow = QueryResultRow>(
                method: string,
                params: ProcedureParams = {},
                txId?: number
            ) => this.call<T>(state, method, params, txId),
            beginTransaction: (label = 'unlabeled') =>
                this.beginTransaction(state, label),
            endTransaction: (id, action) =>
                this.endTransaction(state, id, action),
            poolStats: () => readDatabasePoolStats(pool),
            stop: () => this.stop(state)
        };
    }

    private async call<T extends QueryResultRow>(
        state: BridgeState,
        method: string,
        params: ProcedureParams,
        txId?: number
    ): Promise<QueryResult<T>> {
        assertActive(state.stopped);
        const definition = state.procedures.get(method);
        if (!definition) {
            throw new StoredProcedureBridgeError('DB_METHOD_NOT_FOUND', {
                method
            });
        }
        const args = bindStoredProcedureArguments(method, definition, params);
        const sql = buildStoredProcedureSql(definition);
        if (!txId) {
            assertNoOpenTransaction('main', method);
            return await timeDbCall(
                {path: 'procedure', method: () => method},
                (timing) =>
                    runWithDbCallTiming(timing, () =>
                        sendDbQuery<QueryResult<T>>(
                            state.pool,
                            sql,
                            args,
                            timing
                        )
                    )
            );
        }

        const client = state.transactions.get(txId);
        if (!client) {
            throw new StoredProcedureBridgeError('DB_TRANSACTION_NOT_FOUND', {
                method,
                txId
            });
        }
        return await timeDbCall(
            {path: 'procedure', method: () => method},
            (timing) => sendDbQuery<QueryResult<T>>(client, sql, args, timing)
        );
    }

    private finishTransactionTiming(state: BridgeState, id: number): void {
        const timing = state.timings.get(id);
        if (!timing) return;
        state.timings.delete(id);
        finishDbCall(timing);
    }

    private async beginTransaction(
        state: BridgeState,
        label: string
    ): Promise<number> {
        assertActive(state.stopped);
        assertNoOpenTransaction('main', 'BEGIN');
        const id = ++state.nextTransactionId;
        const timing = isDbCallDetailOn()
            ? startDbCall(`tx:${label}`, 'procedure')
            : undefined;
        const pending = this.openTransaction(state, id, timing);
        state.pending.add(pending);
        try {
            return await pending;
        } catch (error) {
            if (timing) finishDbCall(timing);
            throw error;
        } finally {
            state.pending.delete(pending);
        }
    }

    // Takes a connection, opens the transaction on it and registers it; a stop in between rolls it back.
    private async openTransaction(
        state: BridgeState,
        id: number,
        timing: DbCallTiming | undefined
    ): Promise<number> {
        const client = await runWithDbCallTiming(timing, () =>
            state.pool.connect()
        );
        markDbCall(timing, 'checkoutResumedAt');
        let released = false;
        try {
            assertActive(state.stopped);
            await client.query('BEGIN');
            if (state.stopped) {
                await client.query('ROLLBACK');
                client.release();
                released = true;
                throw new StoredProcedureBridgeError('DB_BRIDGE_STOPPED');
            }
            state.transactions.set(id, client);
            if (timing) state.timings.set(id, timing);
            return id;
        } catch (error) {
            if (!released) {
                client.release(error instanceof Error ? error : true);
            }
            throw error;
        }
    }

    private async endTransaction(
        state: BridgeState,
        id: number,
        action: TransactionAction
    ): Promise<void> {
        if (action !== 'COMMIT' && action !== 'ROLLBACK') {
            throw new StoredProcedureBridgeError(
                'DB_TRANSACTION_ACTION_INVALID',
                {action}
            );
        }
        const client = state.transactions.get(id);
        if (!client) {
            throw new StoredProcedureBridgeError('DB_TRANSACTION_NOT_FOUND', {
                txId: id
            });
        }
        state.transactions.delete(id);
        try {
            await client.query(action);
            client.release();
        } catch (error) {
            client.release(error instanceof Error ? error : true);
            throw error;
        } finally {
            this.finishTransactionTiming(state, id);
        }
    }

    private async stop(state: BridgeState): Promise<void> {
        if (state.stopped) return;
        state.stopped = true;
        const open = [...state.transactions.entries()];
        state.transactions.clear();
        const rollbacks = await Promise.allSettled(
            open.map(async ([id, client]) => {
                try {
                    await client.query('ROLLBACK');
                    client.release();
                } catch (error) {
                    client.release(error instanceof Error ? error : true);
                    throw error;
                } finally {
                    this.finishTransactionTiming(state, id);
                }
            })
        );
        await Promise.allSettled([...state.pending]);
        await state.pool.end();
        const failures = rollbacks
            .filter(
                (result): result is PromiseRejectedResult =>
                    result.status === 'rejected'
            )
            .map((result) => result.reason);
        if (failures.length > 0) {
            throw new AggregateError(
                failures,
                'Failed to roll back active PostgreSQL transactions'
            );
        }
    }
}
