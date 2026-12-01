// Temporary bridge: the boot steps of code not yet under Nest, run in today's
// order between the Postgres and Redis connect and firmware's start. Each step
// names the module that will own it; a step leaves when that module migrates.
import {Inject, Injectable, type OnModuleInit} from '@nestjs/common';

import * as EventDistributor from '../../modules/devices/application/services/EventDistributor';
import {reconcileDeletionJournal} from '../../modules/organization-lifecycle/application/services/organizationDeletionJournal';
import {DeviceInfra} from '../infra/device.infra';
import {FirmwareFacade} from '../wiring/firmware.wiring';

/** The boot step bodies that still live in the app boot. */
export interface LegacyBootStepFunctions {
    installOrganizationDeletion(firmware: FirmwareFacade): Promise<void>;
    restoreOrganizations(): Promise<void>;
    runStartupDataTasks(): Promise<void>;
    applyEnergyHeldCorrection(): Promise<void>;
    initRedisAndDrainers(): Promise<void>;
    armInProcessCaches(): void;
    startIngestReplay(): Promise<void>;
    seedEmSyncQueue(): Promise<void>;
    primeGeoReferenceCaches(): Promise<void>;
}

export const LEGACY_BOOT_STEP_FUNCTIONS = Symbol('LegacyBootStepFunctions');

/** Runs app's remaining boot steps once Postgres and Redis are connected. */
@Injectable()
export class LegacyBootSteps implements OnModuleInit {
    public constructor(
        @Inject(LEGACY_BOOT_STEP_FUNCTIONS)
        private readonly steps: LegacyBootStepFunctions,
        private readonly firmware: FirmwareFacade,
        private readonly devices: DeviceInfra
    ) {}

    public async onModuleInit(): Promise<void> {
        // organization-lifecycle
        const recovery = await reconcileDeletionJournal();
        // organization-lifecycle
        await this.steps.installOrganizationDeletion(this.firmware);
        // organization-lifecycle
        if (recovery.restored) await this.steps.restoreOrganizations();
        // device-admission, audit, alerts-notifications, platform, device-state, identity-access
        await this.steps.runStartupDataTasks();
        // energy-reporting
        await this.steps.applyEnergyHeldCorrection();
        // platform, device-state, audit, energy-reporting, identity-access
        await this.steps.initRedisAndDrainers();
        // device-state, audit
        this.steps.armInProcessCaches();
        // device-state
        await this.devices.load();
        // device-state
        await this.steps.startIngestReplay();
        // device-state
        await this.steps.seedEmSyncQueue();
        // places-dashboards
        await this.steps.primeGeoReferenceCaches();
        // device-state
        await EventDistributor.loadDeviceOrgMap();
    }
}
