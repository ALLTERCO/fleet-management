// Meter counter readings for bills (decision em-billing-counter-total, rule 1): the first status sample of each EM channel per 15-minute step.

import {DeviceConnectionFenceFacade} from '@modules/device-connection/public/facade/deviceConnection.fence.facade';
import {Inject, Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {getLogger} from '@platform/shared/services/logging/logger';
import {toEpochSecondsMs} from '@platform/shared/utils/epochSeconds';

import {METRIC} from '../types/energyMetrics.types';

import type {Provider} from '@nestjs/common';
import type {EmCounterReadingBatch} from '../../public/types/energy.capture.types';
import type {EmCounterReadingQueueOptions} from '../types/energyEmCounterReadingQueue.types';

export type {EmCounterReadingBatch} from '../../public/types/energy.capture.types';

// One warning per device per hour keeps a wrong clock visible without flooding the log.
const SKEW_WARN_EVERY_S = 3_600;
const SKEW_WARN_MAX_DEVICES = 4_096;
// 5% of the bound per drop: a full queue costs O(1) amortized per reading and keeps 95% of the newest.
const DROP_CHUNK_FRACTION = 0.05;

// Lifetime counter fields per record component (EMData.GetStatus, EM1Data.GetStatus).
export const COUNTER_FIELDS: Readonly<
    Record<string, {act: string; ret: string}>
> = {
    emdata: {act: 'total_act', ret: 'total_act_ret'},
    em1data: {act: 'total_act_energy', ret: 'total_act_ret_energy'}
};
const COUNTER_COMPONENT = /^(emdata|em1data):(\d+)$/;

interface EmCounterObservation {
    deviceId: number;
    organizationId?: string;
    /** The physical meter's external id; a hardware swap keeps deviceId. */
    meterId: string;
    /** NotifyStatus params: the changed components and the meter `ts`. */
    params: Record<string, unknown>;
    /** Device status merged with these params, so a counter the message left out still has its value. */
    status: Record<string, unknown>;
    receivedAtSec: number;
}

/** Injection token of the queue's options. */
const EM_COUNTER_READING_QUEUE_OPTIONS = Symbol(
    'EM_COUNTER_READING_QUEUE_OPTIONS'
);

/** The counter-reading queue's options: the memory bound and the drop and clock-skew reports. */
export const emCounterReadingQueueOptionsProvider: Provider = {
    provide: EM_COUNTER_READING_QUEUE_OPTIONS,
    inject: [ObservabilityRecorder],
    useFactory: (
        recorder: ObservabilityRecorder
    ): EmCounterReadingQueueOptions => {
        // The message handler's logger: the counter-reading log lines keep their origin.
        const logger = getLogger('message-parser');
        // The meter cannot report a past counter, so readings are never dropped by age; only the memory bound drops them.
        return {
            maxRows: tuning.energy.emCounterReadingMaxHeldRows,
            onDropped: (rows) => {
                recorder.incrementCounter(
                    METRIC.emCounterReadingDataDropped,
                    rows
                );
                logger.error(
                    'em counter readings: dropped %d oldest held readings, memory bound reached',
                    rows
                );
            },
            onClockSkew: ({deviceId, skewS, warn}) => {
                recorder.incrementCounter(
                    METRIC.emCounterReadingClockSkewSkipped
                );
                if (warn) {
                    logger.warn(
                        'em counter reading skipped: device %d meter clock is %d s off',
                        deviceId,
                        Math.round(skewS)
                    );
                }
            }
        };
    }
};

@Injectable()
export class EmCounterReadingQueue {
    private static readonly STEP_S = 15 * 60;

    // Beyond one step the reading would be filed under the wrong step.
    private static readonly MAX_CLOCK_SKEW_S = EmCounterReadingQueue.STEP_S;

    #batch: EmCounterReadingBatch;
    // Latest queued step and its meter time per `device:channel`.
    #lastStep = new Map<string, {step: number; meterTs: number}>();
    #lastSkewWarn = new Map<number, number>();
    readonly #options: EmCounterReadingQueueOptions;

    constructor(
        @Inject(EM_COUNTER_READING_QUEUE_OPTIONS)
        options: EmCounterReadingQueueOptions,
        private readonly connectionFence: DeviceConnectionFenceFacade
    ) {
        this.#options = options;
        this.#batch = EmCounterReadingQueue.emptyBatch(
            connectionFence.fenceWrites()
        );
    }

    observe(input: EmCounterObservation): void {
        const meterTs = toEpochSecondsMs(input.params.ts, input.receivedAtSec);
        const skewS = meterTs - input.receivedAtSec;
        if (Math.abs(skewS) > EmCounterReadingQueue.MAX_CLOCK_SKEW_S) {
            if (EmCounterReadingQueue.hasCounter(input))
                this.#reportSkew(input, skewS);
            return;
        }
        const step = Math.floor(meterTs / EmCounterReadingQueue.STEP_S);
        const fence = this.connectionFence.deviceFence(input.meterId);
        for (const key of Object.keys(input.params)) {
            const reading = EmCounterReadingQueue.counterReadingOf(
                key,
                input.status
            );
            if (!reading) continue;
            const slot = `${input.organizationId ?? ''}:${input.deviceId}:${reading.channel}`;
            const last = this.#lastStep.get(slot);
            if (last && last.step === step && last.meterTs <= meterTs) continue;
            // A late sample of an older step is still written: the database keeps the earliest by meter time.
            if (!last || step >= last.step)
                this.#lastStep.set(slot, {step, meterTs});
            this.#batch.p_device.push(input.deviceId);
            if (input.organizationId && !this.#batch.p_organization_id)
                this.#batch.p_organization_id = Array(
                    this.#batch.p_device.length - 1
                ).fill(null);
            this.#batch.p_organization_id?.push(input.organizationId ?? null);
            this.#batch.p_channel.push(reading.channel);
            this.#batch.p_meter_id.push(input.meterId);
            this.#batch.p_meter_ts.push(meterTs);
            this.#batch.p_received_at.push(input.receivedAtSec);
            this.#batch.p_act_wh.push(reading.actWh);
            this.#batch.p_act_ret_wh.push(reading.actRetWh);
            this.#batch.fences?.push(fence);
        }
        this.#trim();
    }

    size(): number {
        return this.#batch.p_device.length;
    }

    drain(): EmCounterReadingBatch {
        const snapshot = this.#batch;
        this.#batch = EmCounterReadingQueue.emptyBatch(
            this.connectionFence.fenceWrites()
        );
        return snapshot;
    }

    prepend(batch: EmCounterReadingBatch): void {
        const next = this.#batch;
        this.#batch = {
            p_device: batch.p_device.concat(next.p_device),
            p_organization_id: (
                batch.p_organization_id ?? batch.p_device.map(() => null)
            ).concat(next.p_organization_id ?? next.p_device.map(() => null)),
            p_channel: batch.p_channel.concat(next.p_channel),
            p_meter_id: batch.p_meter_id.concat(next.p_meter_id),
            p_meter_ts: batch.p_meter_ts.concat(next.p_meter_ts),
            p_received_at: batch.p_received_at.concat(next.p_received_at),
            p_act_wh: batch.p_act_wh.concat(next.p_act_wh),
            p_act_ret_wh: batch.p_act_ret_wh.concat(next.p_act_ret_wh),
            ...(next.fences
                ? {fences: (batch.fences ?? []).concat(next.fences)}
                : {})
        };
        this.#trim();
    }

    // Over the bound the oldest readings drop, counted, a whole chunk at once to avoid copies
    #trim(): void {
        if (this.size() <= this.#options.maxRows) return;
        const chunk = Math.ceil(this.#options.maxRows * DROP_CHUNK_FRACTION);
        const excess = Math.min(
            this.size(),
            this.size() - this.#options.maxRows + chunk
        );
        const b = this.#batch;
        this.#batch = {
            p_device: b.p_device.slice(excess),
            p_organization_id: b.p_organization_id?.slice(excess),
            p_channel: b.p_channel.slice(excess),
            p_meter_id: b.p_meter_id.slice(excess),
            p_meter_ts: b.p_meter_ts.slice(excess),
            p_received_at: b.p_received_at.slice(excess),
            p_act_wh: b.p_act_wh.slice(excess),
            p_act_ret_wh: b.p_act_ret_wh.slice(excess),
            ...(b.fences ? {fences: b.fences.slice(excess)} : {})
        };
        this.#options.onDropped(excess);
    }

    #reportSkew(input: EmCounterObservation, skewS: number): void {
        const last = this.#lastSkewWarn.get(input.deviceId);
        const warn =
            last === undefined ||
            input.receivedAtSec - last >= SKEW_WARN_EVERY_S;
        if (warn) {
            this.#lastSkewWarn.delete(input.deviceId);
            this.#lastSkewWarn.set(input.deviceId, input.receivedAtSec);
            if (this.#lastSkewWarn.size > SKEW_WARN_MAX_DEVICES) {
                const oldest = this.#lastSkewWarn.keys().next().value;
                if (oldest !== undefined) this.#lastSkewWarn.delete(oldest);
            }
        }
        this.#options.onClockSkew({deviceId: input.deviceId, skewS, warn});
    }

    private static hasCounter(input: EmCounterObservation): boolean {
        return Object.keys(input.params).some(
            (key) =>
                EmCounterReadingQueue.counterReadingOf(key, input.status) !==
                null
        );
    }

    // Reads the status only for counter components, so a message without one costs a regex test.
    private static counterReadingOf(
        key: string,
        deviceStatus: Record<string, unknown>
    ): {channel: number; actWh: number | null; actRetWh: number | null} | null {
        const match = COUNTER_COMPONENT.exec(key);
        if (!match) return null;
        const status = deviceStatus[key];
        if (typeof status !== 'object' || status === null) return null;
        const fields = COUNTER_FIELDS[match[1]];
        const values = status as Record<string, unknown>;
        const actWh = EmCounterReadingQueue.finiteOrNull(values[fields.act]);
        const actRetWh = EmCounterReadingQueue.finiteOrNull(values[fields.ret]);
        if (actWh === null && actRetWh === null) return null;
        return {channel: Number(match[2]), actWh, actRetWh};
    }

    private static finiteOrNull(value: unknown): number | null {
        return typeof value === 'number' && Number.isFinite(value)
            ? value
            : null;
    }

    private static emptyBatch(fenceWrites: boolean): EmCounterReadingBatch {
        return {
            p_device: [],
            p_channel: [],
            p_meter_id: [],
            p_meter_ts: [],
            p_received_at: [],
            p_act_wh: [],
            p_act_ret_wh: [],
            ...(fenceWrites ? {fences: []} : {})
        };
    }
}
