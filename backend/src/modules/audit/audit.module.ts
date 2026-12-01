// The audit module's entry file.

import {IdentityAccessModule} from '@modules/identity-access/identity-access.module';
import {
    Module,
    type OnApplicationBootstrap,
    type OnModuleDestroy,
    type OnModuleInit
} from '@nestjs/common';
import {RedisModule} from '@platform/redis/redis.module';
import {RpcAuditSink} from '@platform/rpc/types/rpcPorts';
import {BootPhase} from '@platform/shared/services/lifecycle/bootPhase';
import {LoggerFactory} from '@platform/shared/services/logging/loggerFactory';
import {SharedModule} from '@platform/shared/shared.module';

import {AuditPermission} from './api/permissions/audit.permission';
import {AuditRpc} from './api/rpc/audit.rpc';
import {AuditAuthzRpc} from './api/rpc/auditAuthz.rpc';
import {AuthzAuditReadService} from './application/services/auditAuthzRead.service';
import {AuditCsvExportService} from './application/services/auditCsvExport.service';
import {AuditDrainBatchService} from './application/services/auditDrainBatch.service';
import {AuditOverflowService} from './application/services/auditOverflow.service';
import {connectPlatformAudit} from './application/services/auditPlatformPort.service';
import {AuditQuery} from './application/services/auditQuery.service';
import {AuditRpcSink} from './application/services/auditRpcSink.service';
import {setAuditQuery} from './application/services/ports/auditQuery.slot';
import {
    AuditCsvExports,
    AuthzAuditReads
} from './application/types/audit.interfaces';
import {
    AUDIT_EXPORT_CLEANUP_LOGGER,
    AUDIT_RETENTION_LOGGER
} from './application/types/audit.tokens';
import {AuditDrainerWorker} from './application/workers/auditDrainer.worker';
import {AuditDrainerLifecycleWorker} from './application/workers/auditDrainerLifecycle.worker';
import {AuditExportCleanupWorker} from './application/workers/auditExportCleanup.worker';
import {AuditRetentionScheduler} from './application/workers/auditRetention.scheduler';
import {Audit} from './public/audit.lifecycle';
import {AuditFacadeModule} from './public/auditFacade.module';

import type {Provider, Type} from '@nestjs/common';

export {AUDIT_RPC, AUTHZ_AUDIT_RPC} from './api/dto/auditRpc.dto';
export {AuditLog} from './application/services/auditLog.service';
export {AuditOverflowService} from './application/services/auditOverflow.service';
export {AuditRpcSink} from './application/services/auditRpcSink.service';
export {setDeviceOrganization} from './application/services/ports/deviceOrganization.slot';
export {setExportOwnership} from './application/services/ports/exportOwnership.slot';
export {setNodeRedSender} from './application/services/ports/nodeRedSender.slot';
export {AuditDrainerWorker} from './application/workers/auditDrainer.worker';
export {AuditDrainerLifecycleWorker} from './application/workers/auditDrainerLifecycle.worker';
export {Audit, scrubHistoricalAuditSecrets} from './public/audit.lifecycle';
export {AuditFacade} from './public/facade/audit.facade';
export {AuditAccess} from './public/ports/audit.access.port';
export {AuditCallContext} from './public/ports/audit.callContext.port';
export {ExportOwnership} from './public/ports/audit.exportOwnership.port';
export {NodeRedSender} from './public/ports/audit.nodeRedSender.port';

function loggerProvider(token: symbol, category: string): Provider {
    return {
        provide: token,
        useFactory: (loggers: LoggerFactory) => loggers.get(category),
        inject: [LoggerFactory]
    };
}

const IMPORTS: Type[] = [
    SharedModule,
    IdentityAccessModule,
    RedisModule,
    AuditFacadeModule
];

const PROVIDERS: Provider[] = [
    AuditQuery,
    {
        provide: 'AUDIT_QUERY_SLOT',
        useFactory: (instance: AuditQuery) => {
            setAuditQuery(instance);
        },
        inject: [AuditQuery]
    },
    loggerProvider(AUDIT_RETENTION_LOGGER, 'AuditRetentionScheduler'),
    loggerProvider(AUDIT_EXPORT_CLEANUP_LOGGER, 'audit-export'),
    {provide: AuditCsvExports, useClass: AuditCsvExportService},
    {provide: AuthzAuditReads, useClass: AuthzAuditReadService},
    AuditPermission,
    AuditRpc,
    AuditAuthzRpc,
    AuditRpcSink,
    {provide: RpcAuditSink, useExisting: AuditRpcSink},
    AuditRetentionScheduler,
    AuditExportCleanupWorker,
    AuditOverflowService,
    AuditDrainBatchService,
    AuditDrainerWorker,
    AuditDrainerLifecycleWorker,
    Audit
];

// The queue, spill and drainer keep their the app boot boot and shutdown steps.
/** Audit's queue, overflow stream, drainer and sweeps; rpc-core's audit sink. */
@Module({
    imports: IMPORTS,
    providers: PROVIDERS,
    exports: [AuditFacadeModule, Audit, RpcAuditSink]
})
export class AuditModule
    implements OnModuleInit, OnApplicationBootstrap, OnModuleDestroy
{
    public constructor(
        private readonly bootPhase: BootPhase,
        private readonly retention: AuditRetentionScheduler,
        private readonly exportCleanup: AuditExportCleanupWorker
    ) {}

    // Inside createAppContext, before web, sockets and metrics start.
    public onModuleInit(): void {
        connectPlatformAudit();
    }

    // At boot complete, after RuleSweep; AppModule imports audit after firmware.
    public onApplicationBootstrap(): void {
        this.bootPhase.onBootComplete(() => {
            this.exportCleanup.start();
            this.retention.start();
        });
    }

    public onModuleDestroy(): void {
        this.retention.stop();
        this.exportCleanup.stop();
    }
}
