// Each flush also stamps devices this process holds, so last_seen is late by one interval

import {DevicesEventsFacade} from '@modules/devices/public/facade/devices.events.facade';
import {DevicesRegistryFacade} from '@modules/devices/public/facade/devices.registry.facade';
import {Injectable} from '@nestjs/common';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {internalCaller} from '@platform/rpc/callerFactory';
import {
    createQueueFlusher,
    type QueueFlusherHandle
} from '@platform/shared/services/queueFlusher';

import {DeviceIngressRepository} from '../../../adapters/repositories/deviceIngress/deviceIngressRepository';
import {CONN_METRIC} from '../../types/deviceConnectionMetrics.types';
import {
    DEVICE_SEEN_STAMP_INTERVAL_MS,
    seenBatchFor
} from '../../utils/deviceConnectionSeenQueue.util';
import {DeviceSeenQueue} from './deviceSeenQueue';

import type {ShellyEvent} from '@platform/rpc/types';
import type {DeviceSeenBatch} from '../../types/deviceIngress/deviceConnectionDeviceSeenQueue.types';

const FLUSH_RETRY_MAX = 50_000;
const DISCONNECT_EVENT = 'Shelly.Disconnect';

/** The "last seen" write-behind, as the app boot starts and stops it. */
interface DeviceSeenBackgroundWork {
    start(): void;
    recordDeviceDisconnect(event: unknown): void;
    stop(): Promise<void>;
}

/** Runs the device "last seen" write-behind and records disconnect moments. */
@Injectable()
export class DeviceSeenFlusher implements DeviceSeenBackgroundWork {
    private handle: QueueFlusherHandle | null = null;
    private disconnectListener: number | null = null;

    public constructor(
        private readonly deviceSeenQueue: DeviceSeenQueue,
        private readonly ingressRepository: DeviceIngressRepository,
        private readonly devicesRegistry: DevicesRegistryFacade,
        private readonly devicesEvents: DevicesEventsFacade,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    public start(): void {
        this.handle ??= createQueueFlusher<DeviceSeenBatch>({
            name: 'device_ingress_seen',
            counters: {
                flushes: 'device_ingress_seen_flushes',
                flushesSkipped: 'device_ingress_seen_flushes_skipped',
                flushErrors: 'device_ingress_seen_flush_errors',
                dataDropped: 'device_ingress_seen_data_dropped'
            },
            queue: this.deviceSeenQueue,
            beforeTick: () =>
                this.deviceSeenQueue.stampConnected(
                    this.devicesRegistry.getAll(),
                    Date.now()
                ),
            flush: (batch) => this.flushSeen(batch),
            batchSize: (batch) => batch.p_external.length,
            intervalMs: DEVICE_SEEN_STAMP_INTERVAL_MS,
            retryMax: FLUSH_RETRY_MAX
        });
        this.disconnectListener ??= this.devicesEvents.addEventListener(
            internalCaller(),
            DISCONNECT_EVENT,
            {},
            (event) => this.recordDeviceDisconnect(event)
        );
    }

    public recordDeviceDisconnect(event: unknown): void {
        const {params} = event as ShellyEvent.Disconnect;
        if (typeof params?.shellyID !== 'string') return;
        if (typeof params.emittedAt !== 'number') return;
        this.deviceSeenQueue.enqueue({
            reportedExternalId: params.shellyID,
            seenAtMs: params.emittedAt,
            posture: null
        });
    }

    // Flush the last buffered batch on stop so a reboot doesn't drop pending seen stamps
    public async stop(): Promise<void> {
        if (this.disconnectListener !== null) {
            this.devicesEvents.removeEventListener(
                this.disconnectListener,
                DISCONNECT_EVENT
            );
            this.disconnectListener = null;
        }
        await this.handle?.stop();
        this.handle = null;
    }

    // Rows another writer held were skipped, not lost; re-queue under anything newer
    private async flushSeen(batch: DeviceSeenBatch): Promise<void> {
        const skipped = await this.ingressRepository.markDeviceSeenBatch(batch);
        if (skipped.length === 0) return;
        this.observabilityRecorder.incrementCounter(
            CONN_METRIC.deviceIngressSeenRowsRetried,
            skipped.length
        );
        this.deviceSeenQueue.prepend(seenBatchFor(batch, skipped));
    }
}
