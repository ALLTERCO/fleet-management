import {Injectable, type OnModuleInit} from '@nestjs/common';

import {DeviceConnectionEnergyLiveQueues} from '../../modules/device-connection/public/ports/deviceConnection.energyLiveQueues.port';
import {EmCounterReadingQueue} from '../../modules/energy/application/services/emCounterReadingQueue';
import {EmStatsQueueService} from '../../modules/energy/application/services/emStatsQueue';
import {ShellyEmHandler} from '../../modules/energy/application/services/shellyEmHandler';

import type {EmStatsWriteBatch} from '../../modules/device-connection/public/types/deviceConnection.emStatsWrite.types';
import type {
    EmCounterObservationInput,
    EmCounterReadingBatch,
    EmRecordPushInput,
    EnergyLiveDevice
} from '../../modules/device-connection/public/types/deviceConnection.energyLiveQueues.types';
import type {EmHandler} from '../../modules/energy/application/types/energyShellyEmHandler.types';
import type {ShellyMessageIncoming} from '../../platform/rpc/types';

/** device-connection's energy live queues port over energy's em_stats queue, its one counter-reading queue and its one em handler. */
@Injectable()
export class DeviceConnectionEnergyLiveQueuesAdapter
    implements DeviceConnectionEnergyLiveQueues, OnModuleInit
{
    // Set in onModuleInit: starting the em handler registers emSync and starts its sync tick.
    #em: EmHandler | undefined;

    public constructor(
        private readonly emStatsQueue: EmStatsQueueService,
        private readonly shellyEmHandler: ShellyEmHandler,
        private readonly counterReadings: EmCounterReadingQueue
    ) {}

    // AppPortsModule is global, so Nest runs this before every other module's hook and every boot step.
    public onModuleInit(): void {
        this.#em = this.shellyEmHandler.InitEm();
    }

    #emHandler(): EmHandler {
        if (!this.#em) {
            throw new Error(
                'energy live queues adapter: em handler used before onModuleInit'
            );
        }
        return this.#em;
    }

    public emStatsSize(): number {
        return this.emStatsQueue.emStatsQueue.size();
    }

    public emStatsDrain(): EmStatsWriteBatch {
        return this.emStatsQueue.emStatsQueue.drain();
    }

    public emStatsDrainSettled(): EmStatsWriteBatch {
        return this.emStatsQueue.emStatsQueue.drainSettled();
    }

    public emStatsPrepend(batch: EmStatsWriteBatch): void {
        this.emStatsQueue.emStatsQueue.prepend(batch);
    }

    public counterReadingSize(): number {
        return this.counterReadings.size();
    }

    public counterReadingDrain(): EmCounterReadingBatch {
        return this.counterReadings.drain();
    }

    // A counter reading never changes once held, so every held row is settled:
    // the same rows the flusher's drain() fallback takes today.
    public counterReadingDrainSettled(): EmCounterReadingBatch {
        return this.counterReadings.drain();
    }

    public counterReadingPrepend(batch: EmCounterReadingBatch): void {
        this.counterReadings.prepend(batch);
    }

    public observe(input: EmCounterObservationInput): void {
        this.counterReadings.observe(input);
    }

    public seedFromDevices(
        devices: ReadonlyArray<EnergyLiveDevice>
    ): Promise<void> {
        return this.#emHandler().seedFromDevices(devices);
    }

    public acceptRecordPush(push: EmRecordPushInput): void {
        this.#emHandler().acceptRecordPush(push);
    }

    public evaluate(
        message: ShellyMessageIncoming,
        device: EnergyLiveDevice
    ): void {
        this.#emHandler().evaluate(message, device);
    }
}
