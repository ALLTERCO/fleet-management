import {Injectable} from '@nestjs/common';

import {getLogger} from '../../shared/services/logging/logger';

import type {Pool} from 'pg';
import type {PostgresStoredProcedureBridge} from '../types/databaseStoredProcedureBridge.types';

export type DbMethodCaller = <T = any>(
    name: string,
    params: any,
    txId?: number
) => Promise<T>;

/** What the takers of PostgresRuntime use. */
export interface PostgresRuntimeContract
    extends Pick<
        PostgresRuntime,
        | 'logger'
        | 'callDbMethod'
        | 'mainDbBridge'
        | 'sharedPool'
        | 'dbRuntimeRefreshTimer'
        | 'lastDbRuntimeWarning'
        | 'lastTimeoutWarnTs'
        | 'requireCall'
    > {}

/** The one live database connection state: pool, stored-procedure caller, runtime refresh timer and warning throttles. */
@Injectable()
export class PostgresRuntime implements PostgresRuntimeContract {
    public readonly logger = getLogger('postgres');
    public callDbMethod: DbMethodCaller | undefined;
    public mainDbBridge: PostgresStoredProcedureBridge | undefined;
    // The one pool behind both the stored-procedure bridge and queryRows.
    public sharedPool: Pool | undefined;
    public dbRuntimeRefreshTimer: NodeJS.Timeout | undefined;
    public lastDbRuntimeWarning = '';
    public lastTimeoutWarnTs = 0;

    /** The stored-procedure caller; throws while the database is not initialised. */
    public requireCall(): DbMethodCaller {
        if (!this.callDbMethod) throw new Error('Database not ready');
        return this.callDbMethod;
    }
}
