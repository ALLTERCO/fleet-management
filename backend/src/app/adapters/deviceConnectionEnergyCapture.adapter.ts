import {Injectable} from '@nestjs/common';

import {DeviceConnectionEnergyCapture} from '../../modules/device-connection/public/ports/deviceConnection.energyCapture.port';
import {LifetimeQueueService} from '../../modules/devices/application/services/lifetimeQueue';
import {EmStatsQueueService} from '../../modules/energy/application/services/emStatsQueue';
import * as energyCapture from '../../modules/energy/application/services/energyCapture';
import * as energyClassifier from '../../modules/energy/application/services/energyClassifier';
import {EnergyClassifierCacheService} from '../../modules/energy/application/services/energyClassifierCache';
import {EnergyOverrideCacheService} from '../../modules/energy/application/services/energyOverrideCache';
import {tuning} from '../../platform/config';

import type {
    DomainSignals,
    EnergyCaptureRowDeps,
    EnergyRowInput
} from '../../modules/device-connection/public/types/deviceConnection.energyCapture.types';

/** device-connection's energy-capture port over energy's capture, with energy's queue and caches and devices' lifetime queue. */
@Injectable()
export class DeviceConnectionEnergyCaptureAdapter
    implements DeviceConnectionEnergyCapture
{
    public constructor(
        private readonly emStatsQueue: EmStatsQueueService,
        private readonly classifierCache: EnergyClassifierCacheService,
        private readonly overrideCache: EnergyOverrideCacheService,
        private readonly lifetimeQueueService: LifetimeQueueService
    ) {}

    public captureEnergyRow(
        row: EnergyRowInput,
        deps: EnergyCaptureRowDeps
    ): void {
        energyCapture.captureEnergyRow(row, tuning.energyClassifier, {
            queue: this.emStatsQueue.emStatsQueue,
            lifetimeQueue: this.lifetimeQueueService.lifetimeQueue,
            onRowResolved: deps.onRowResolved,
            legacyResolve: deps.legacyResolve,
            parity: deps.parity,
            classifierCache: this.classifierCache.energyClassifierCache,
            componentConfigResolver: deps.componentConfigResolver,
            componentSignalResolver: deps.componentSignalResolver,
            acMinVoltage: deps.acMinVoltage,
            overrideCache: this.overrideCache.energyOverrideCache
        });
    }

    public invalidateClassifierDevice(shellyId: string): void {
        this.classifierCache.energyClassifierCache.invalidateDevice(shellyId);
    }

    public domainContradictsSignals(
        domain: string,
        signals: DomainSignals
    ): boolean {
        return energyClassifier.domainContradictsSignals(domain, signals);
    }
}
