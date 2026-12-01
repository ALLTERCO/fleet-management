import {Injectable} from '@nestjs/common';

import {DeviceConnectionEmStatsWrite} from '../../modules/device-connection/public/ports/deviceConnection.emStatsWrite.port';
import {EmLiveDebugCaptureService} from '../../modules/energy/application/services/emLiveDebugCapture';
import {EmStatsOverflowDrainer} from '../../modules/energy/application/services/emStatsOverflowDrainer';
import {EnergyRollup} from '../../modules/energy/application/services/energyRollup';
import {splitEmStatsBatch} from '../../modules/energy/application/utils/energyRollupServices.util';

import type {
    EmLiveDebugValue,
    EmStatsAppendOptions,
    EmStatsWriteBatch
} from '../../modules/device-connection/public/types/deviceConnection.emStatsWrite.types';

/** device-connection's em_stats write port over energy's rollup, overflow store and live debug capture. */
@Injectable()
export class DeviceConnectionEmStatsWriteAdapter
    implements DeviceConnectionEmStatsWrite
{
    public constructor(
        private readonly energyRollup: EnergyRollup,
        private readonly emStatsOverflow: EmStatsOverflowDrainer,
        private readonly emLiveDebug: EmLiveDebugCaptureService
    ) {}

    public appendEmStats(
        batch: EmStatsWriteBatch,
        options: EmStatsAppendOptions
    ): Promise<void> {
        return this.energyRollup.appendEmStats(batch, {
            callDb: options.callDb
        });
    }

    public splitEmStatsBatch(
        batch: EmStatsWriteBatch,
        maxRows: number
    ): EmStatsWriteBatch[] {
        return splitEmStatsBatch(batch, maxRows);
    }

    public spillEmStatsBatch(batch: EmStatsWriteBatch): Promise<void> {
        return this.emStatsOverflow.spillEmStatsBatch(batch);
    }

    public recordEmLiveDebugValue(value: EmLiveDebugValue): void {
        this.emLiveDebug.record(value);
    }
}
