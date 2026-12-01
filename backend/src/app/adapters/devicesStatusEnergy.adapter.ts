import {Injectable} from '@nestjs/common';

import {DevicesStatusEnergy} from '../../modules/devices/public/ports/devices.statusEnergy.port';
import {EmStatsQueueService} from '../../modules/energy/application/services/emStatsQueue';
import * as energyCapture from '../../modules/energy/application/services/energyCapture';

import type {DevicesStatusEmStatsRow} from '../../modules/devices/public/types/devices.statusEnergy.types';

/** devices' status energy port over energy's counter rule and em_stats queue. */
@Injectable()
export class DevicesStatusEnergyAdapter implements DevicesStatusEnergy {
    public constructor(private readonly emStatsQueue: EmStatsQueueService) {}

    public positiveDelta(current: number, last: number): number | null {
        return energyCapture.positiveDelta(current, last);
    }

    public enqueueEmStatsRow(row: DevicesStatusEmStatsRow): void {
        this.emStatsQueue.emStatsQueue.enqueue(row);
    }
}
