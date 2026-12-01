// The database platform area's Nest module: what it provides and exports.
import {Global, Module} from '@nestjs/common';

import {DatabaseCallCount} from './services/databaseCallCount.service';
import {DatabaseCallTimingScope} from './services/databaseCallTimingScope.service';
import {PostgresRuntime} from './services/databasePostgresRuntime.service';
import {StoredProcedureBridgeFactory} from './services/databasePostgresStoredProcedureBridge.service';
import {DatabasePostgresTx} from './services/databasePostgresTx.service';
import {DatabaseRuntimePrivileges} from './services/databaseRuntimePrivileges.service';
import {DatabaseStatistics} from './services/databaseStatistics.service';
import {DatabaseTransactionScope} from './services/databaseTransactionScope.service';
import {DatabaseWorkPriority} from './services/databaseWorkPriority.service';
import {databaseCallCount} from './services/ports/callCount.slot';
import {databaseCallTimingScope} from './services/ports/callTimingScope.slot';
import {DatabaseToolsSlot} from './services/ports/databaseTools.slot';
import {
    readyPostgresRuntime,
    setPostgresRuntime
} from './services/ports/postgresRuntime.slot';
import {databasePostgresTx} from './services/ports/postgresTx.slot';
import {databaseStatistics} from './services/ports/statistics.slot';
import {databaseTransactionScope} from './services/ports/transactionScope.slot';
import {databaseWorkPriority} from './services/ports/workPriority.slot';

/** Home for the pool, transaction and query-scope providers; global because nearly every module reads the database. */
@Global()
@Module({
    providers: [
        {provide: DatabaseCallTimingScope, useFactory: databaseCallTimingScope},
        PostgresRuntime,
        StoredProcedureBridgeFactory,
        DatabaseRuntimePrivileges,
        {
            provide: DatabaseTransactionScope,
            useFactory: databaseTransactionScope
        },
        {provide: DatabaseWorkPriority, useFactory: databaseWorkPriority},
        {provide: DatabaseCallCount, useFactory: databaseCallCount},
        {provide: DatabaseStatistics, useFactory: databaseStatistics},
        {provide: DatabasePostgresTx, useFactory: databasePostgresTx},
        // Plain function files read the runtime through the slot; Nest builds it before any boot step.
        {
            provide: 'POSTGRES_RUNTIME_SLOT',
            useFactory: (runtime: PostgresRuntime) => {
                setPostgresRuntime(runtime);
            },
            inject: [PostgresRuntime]
        },
        // The boot function reads the bridge factory and the privileges checker through the slot too.
        {
            provide: 'DATABASE_TOOLS_SLOT',
            useFactory: (
                bridges: StoredProcedureBridgeFactory,
                privileges: DatabaseRuntimePrivileges
            ) => {
                DatabaseToolsSlot.setTools({bridges, privileges});
            },
            inject: [StoredProcedureBridgeFactory, DatabaseRuntimePrivileges]
        }
    ],
    exports: [
        DatabaseCallTimingScope,
        PostgresRuntime,
        DatabaseWorkPriority,
        DatabaseTransactionScope,
        DatabaseCallCount,
        DatabaseStatistics,
        DatabasePostgresTx
    ]
})
export class DatabaseModule {}
