import {AlertsNotificationsModule} from '@modules/alerts-notifications/alerts-notifications.module';
import {DevicesModule} from '@modules/devices/devices.module';
import {IdentityAccessModule} from '@modules/identity-access/identity-access.module';
import {OrganizationModule} from '@modules/organization/organization.module';
import {OrganizationFirmwareJobsFacade} from '@modules/organization/public/facade/organization.firmwareJobs.facade';
import {PlacesDashboardsModule} from '@modules/places-dashboards/places-dashboards.module';
import {
    Module,
    type OnApplicationBootstrap,
    type OnModuleDestroy,
    type OnModuleInit
} from '@nestjs/common';
import {AppConfig} from '@platform/config/services/configAppConfig.service';
import {RedisModule} from '@platform/redis/redis.module';
import {RegistryModule} from '@platform/rpc/rpc-core.module';
import {BootPhase} from '@platform/shared/services/lifecycle/bootPhase';
import {LoggerFactory} from '@platform/shared/services/logging/loggerFactory';
import {SharedModule} from '@platform/shared/shared.module';

import {FirmwarePermission} from './api/permissions/firmware.permission';
import {FirmwareRpc} from './api/rpc/firmware.rpc';
import {FirmwareOtaRpc} from './api/rpc/firmwareOta.rpc';
import {FirmwareAutoUpdateService} from './application/services/firmwareAutoUpdate.service';
import {FirmwareAutoUpdateCandidateService} from './application/services/firmwareAutoUpdateCandidate.service';
import {FirmwareAutoUpdateRunService} from './application/services/firmwareAutoUpdateRun.service';
import {FirmwareCheckService} from './application/services/firmwareCheck.service';
import {FirmwareDownloadTokenService} from './application/services/firmwareDownloadToken.service';
import {FirmwareFileSystemService} from './application/services/firmwareFileSystem.service';
import {FirmwareLibraryService} from './application/services/firmwareLibrary.service';
import {FirmwareLockService} from './application/services/firmwareLock.service';
import {FirmwareOrganizationPurgeService} from './application/services/firmwareOrganizationPurge.service';
import {FirmwareOtaProgressService} from './application/services/firmwareOtaProgress.service';
import {FirmwareSchedulerStoreService} from './application/services/firmwareSchedulerStore.service';
import {FirmwareSettingsService} from './application/services/firmwareSettings.service';
import {FirmwareSettingsFileService} from './application/services/firmwareSettingsFile.service';
import {FirmwareTemporaryFilesService} from './application/services/firmwareTemporaryFiles.service';
import {FirmwareUpdateJobService} from './application/services/firmwareUpdateJob.service';
import {FirmwareUpdateTargetService} from './application/services/firmwareUpdateTarget.service';
import {FirmwareUpdateVerificationService} from './application/services/firmwareUpdateVerification.service';
import {FirmwareUploadService} from './application/services/firmwareUpload.service';
import {
    type FirmwareJobWorkerSettings,
    type FirmwareSchedulerStoreSettings,
    type FirmwareUnitProcessor
} from './application/types/firmware.interfaces';
import {
    FIRMWARE_AUTO_UPDATE_RUNNER,
    FIRMWARE_JOB_LOGGER,
    FIRMWARE_JOB_WORKER_SETTINGS,
    FIRMWARE_LIBRARY_LOGGER,
    FIRMWARE_LOGGER,
    FIRMWARE_SCHEDULER_LOGGER,
    FIRMWARE_SCHEDULER_STORE_SETTINGS,
    FIRMWARE_UNIT_PROCESSOR
} from './application/types/firmware.tokens';
import {FirmwareScheduler} from './application/workers/firmware.scheduler';
import {FirmwareJobWorker} from './application/workers/firmwareJob.worker';
import {FirmwareFacade} from './public/facade/firmware.facade';

import type {Provider, Type} from '@nestjs/common';

export {
    firmwareLibraryPath,
    temporaryFirmwareUploadsPath
} from '@platform/config/firmware';

export {FirmwareFacade} from './public/facade/firmware.facade';

export type {FirmwareFileDownloads} from './application/types/firmware.interfaces';
export type {
    FirmwareStoredFile,
    FirmwareUploadInput
} from './application/types/firmware.types';

function loggerProvider(token: symbol, category: string): Provider {
    return {
        provide: token,
        useFactory: (loggers: LoggerFactory) => loggers.get(category),
        inject: [LoggerFactory]
    };
}

const PROVIDERS: Provider[] = [
    loggerProvider(FIRMWARE_LOGGER, 'FirmwareComponent'),
    loggerProvider(FIRMWARE_LIBRARY_LOGGER, 'firmware-library'),
    loggerProvider(FIRMWARE_JOB_LOGGER, 'firmware-job-worker'),
    loggerProvider(FIRMWARE_SCHEDULER_LOGGER, 'FirmwareScheduler'),
    {
        provide: FIRMWARE_JOB_WORKER_SETTINGS,
        useFactory: ({tuning}: AppConfig): FirmwareJobWorkerSettings => ({
            unitTimeoutMs: tuning.firmware.unitTimeoutMs,
            pollIntervalMs: tuning.firmware.jobPollIntervalMs,
            concurrency: tuning.firmware.jobConcurrency,
            jobTimeoutMs: tuning.firmware.jobTimeoutMs
        }),
        inject: [AppConfig]
    },
    {
        provide: FIRMWARE_SCHEDULER_STORE_SETTINGS,
        useFactory: ({tuning}: AppConfig): FirmwareSchedulerStoreSettings => ({
            keyPrefix: tuning.redis.keyPrefix,
            fireClaimTtlSec: tuning.firmware.schedulerFireClaimTtlSec
        }),
        inject: [AppConfig]
    },
    {
        provide: FIRMWARE_UNIT_PROCESSOR,
        useFactory: (
            updateJobs: FirmwareUpdateJobService
        ): FirmwareUnitProcessor => updateJobs.processUnit.bind(updateJobs),
        inject: [FirmwareUpdateJobService]
    },
    {
        provide: FIRMWARE_AUTO_UPDATE_RUNNER,
        useFactory: (
            autoUpdateRun: FirmwareAutoUpdateRunService
        ): FirmwareAutoUpdateRunService['run'] =>
            autoUpdateRun.run.bind(autoUpdateRun),
        inject: [FirmwareAutoUpdateRunService]
    },
    FirmwareDownloadTokenService,
    FirmwareFileSystemService,
    FirmwareTemporaryFilesService,
    FirmwareLibraryService,
    FirmwareUploadService,
    FirmwareOrganizationPurgeService,
    FirmwareLockService,
    FirmwareCheckService,
    FirmwareSettingsFileService,
    FirmwareSettingsService,
    FirmwareAutoUpdateService,
    FirmwareAutoUpdateCandidateService,
    FirmwareAutoUpdateRunService,
    FirmwareUpdateTargetService,
    FirmwareUpdateVerificationService,
    FirmwareUpdateJobService,
    FirmwareOtaProgressService,
    FirmwareSchedulerStoreService,
    FirmwareJobWorker,
    FirmwareScheduler,
    FirmwarePermission,
    FirmwareRpc,
    FirmwareOtaRpc,
    FirmwareFacade
];

const IMPORTS: Type[] = [
    SharedModule,
    IdentityAccessModule,
    AlertsNotificationsModule,
    PlacesDashboardsModule,
    OrganizationModule,
    DevicesModule,
    RedisModule,
    RegistryModule
];

/** Firmware's services and workers; its two HTTP routes are in the web module. */
@Module({
    imports: IMPORTS,
    providers: PROVIDERS,
    exports: [FirmwareFacade]
})
export class FirmwareModule
    implements OnModuleInit, OnApplicationBootstrap, OnModuleDestroy
{
    public constructor(
        private readonly bootPhase: BootPhase,
        private readonly jobs: OrganizationFirmwareJobsFacade,
        private readonly autoUpdate: FirmwareAutoUpdateService,
        private readonly temporaryFiles: FirmwareTemporaryFilesService,
        private readonly scheduler: FirmwareScheduler,
        private readonly worker: FirmwareJobWorker
    ) {}

    public onModuleInit(): void {
        this.jobs.registerSystemJobAuthorityChecker((authority, deviceId) =>
            this.autoUpdate.allowsSystemJob(authority, deviceId)
        );
    }

    // Starts at boot complete, after AlertEngine.start(), so no firmware alert is dropped.
    public onApplicationBootstrap(): void {
        this.bootPhase.onBootComplete(() => this.startBackgroundWork());
    }

    public async onModuleDestroy(): Promise<void> {
        this.scheduler.stop();
        await this.temporaryFiles.stopCleanup();
        this.worker.stop();
    }

    private async startBackgroundWork(): Promise<void> {
        // Leftover temporary uploads go before the periodic sweep is armed.
        await this.temporaryFiles.cleanupStale();
        this.temporaryFiles.startCleanup();
        this.scheduler.start();
        await this.worker.start();
    }
}
