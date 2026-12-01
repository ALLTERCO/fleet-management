import {Injectable} from '@nestjs/common';

import {AnomalyBand} from '../../modules/alerts-notifications/application/services/alert/evaluators/anomalyBand';
import {ChangeEvent} from '../../modules/alerts-notifications/application/services/alert/evaluators/changeEvent';
import {DevicesDeviceRemovalCaches} from '../../modules/devices/public/ports/devices.deviceRemovalCaches.port';
import {EnergyClassifierCacheService} from '../../modules/energy/application/services/energyClassifierCache';
import {EnergyOverrideCacheService} from '../../modules/energy/application/services/energyOverrideCache';

/** devices' removal caches port over energy's and alerts' per-device caches. */
@Injectable()
export class DevicesDeviceRemovalCachesAdapter
    implements DevicesDeviceRemovalCaches
{
    public constructor(
        private readonly classifierCache: EnergyClassifierCacheService,
        private readonly overrideCache: EnergyOverrideCacheService,
        private readonly anomalyBand: AnomalyBand,
        private readonly changeEvent: ChangeEvent
    ) {}

    public clearEnergyClassifierCacheForDevice(shellyID: string): void {
        this.classifierCache.energyClassifierCache.invalidateDevice(shellyID);
    }

    public clearEnergyOverrideCacheForDevice(deviceId: number): void {
        this.overrideCache.energyOverrideCache.invalidateDevice(deviceId);
    }

    public clearAnomalyBandCacheForDevice(subjectId: string): void {
        this.anomalyBand.clearAnomalyBandCacheForDevice(subjectId);
    }

    public clearChangeEventCacheForDevice(subjectId: string): void {
        this.changeEvent.clearChangeEventCacheForDevice(subjectId);
    }
}
