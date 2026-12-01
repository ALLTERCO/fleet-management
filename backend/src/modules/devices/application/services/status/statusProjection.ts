import {randomUUID} from 'node:crypto';

import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../../platform/config';
import * as PostgresProvider from '../../../../../platform/database/PostgresProvider';
import {ObservabilityRecorder} from '../../../../../platform/observability/services/observabilityRecorder.service';
import {enqueueEmStatsRow, positiveDelta} from '../ports/statusEnergy.slot';
import {
    bluetoothProjectedStatusBatch,
    projectStatusBatch,
    recordBluetoothGatewayStatusBatch
} from '../ports/statusVirtualProjection.slot';
import {
    type VirtualCounterRow,
    type VirtualOperationalMetricRow,
    type VirtualStatusEntry,
    virtualNumericRows
} from '../sensor/virtualSensorCapture';
import {deviceConfigResolver} from '../sensor/virtualSensorConfig';
import {captureSensorRows} from '../sensorCapture';
import {statusBatchTimestampToIso} from './batchCoalescer';
import {StatusStream} from './StatusStream';
import {pushStatusBatches} from './statusBatchReceipt';

import type {
    StatusBatch,
    StatusBatchReceipt,
    StatusSourceDevice
} from '../../../public/types/devices.batchCoalescer.types';

export interface ProjectedBluetoothStatusDeps {
    appendRedis(input: {
        batch: StatusBatch;
        organizationIds: readonly string[];
        sourceDevices?: readonly StatusSourceDevice[];
        receipt?: StatusBatchReceipt;
    }): Promise<void>;
    writePostgres(
        batch: StatusBatch,
        sourceDevices: readonly StatusSourceDevice[],
        rowBatchIds?: readonly string[]
    ): Promise<unknown>;
}

// The projection input of a persisted batch: rows with a valid timestamp, in order.
export function persistedStatusEntries(
    batch: StatusBatch,
    sourceDevices: readonly StatusSourceDevice[]
) {
    const organizationByDevice = new Map(
        sourceDevices.map((device) => [
            device.deviceListId,
            device.organizationId
        ])
    );
    const entries = [];
    // Rows of one device frame share a timestamp, so each is converted once.
    let lastSeconds: number | undefined;
    let lastTs: string | null = null;
    for (let i = 0; i < batch.p_ts.length; i++) {
        if (batch.p_ts[i] !== lastSeconds) {
            lastSeconds = batch.p_ts[i];
            lastTs = statusBatchTimestampToIso(lastSeconds);
        }
        const ts = lastTs;
        if (!ts) continue;
        entries.push({
            sourceDeviceListId: batch.p_id[i] as number,
            organizationId: organizationByDevice.get(batch.p_id[i] as number),
            field: batch.p_field[i] as string,
            value: batch.p_value[i],
            prevValue: batch.p_prev_value[i],
            ts
        });
    }
    return entries;
}

/** What StatusProjection offers its takers. */
export interface StatusProjectionContract
    extends Pick<
        StatusProjection,
        'routeProjectedBluetoothStatus' | 'projectPersistedStatusBatch'
    > {}

@Injectable()
export class StatusProjection implements StatusProjectionContract {
    private readonly projectedBluetoothStatusDeps: ProjectedBluetoothStatusDeps;

    public constructor(
        private readonly statusStream: StatusStream,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {
        this.projectedBluetoothStatusDeps = {
            appendRedis: (input) => this.statusStream.appendStatusBatch(input),
            writePostgres: (batch, sourceDevices, rowBatchIds) => {
                const receipt = `blu-${randomUUID()}`;
                return pushStatusBatches(
                    'direct',
                    batch,
                    rowBatchIds ?? batch.p_id.map(() => `${receipt}.0`),
                    sourceDevices
                );
            }
        };
    }

    public async routeProjectedBluetoothStatus(
        batch: StatusBatch,
        organizationIds: readonly string[],
        redisFirst: boolean = tuning.status.redisFirst,
        deps: ProjectedBluetoothStatusDeps = this.projectedBluetoothStatusDeps,
        sourceDevices: readonly StatusSourceDevice[] = []
    ): Promise<void> {
        if (redisFirst) {
            const receipt = sourceDevices.length
                ? {
                      batchId: `blu-${randomUUID()}`,
                      firstChunk: 0,
                      chunkRows: Math.max(1, batch.p_id.length)
                  }
                : undefined;
            try {
                await deps.appendRedis({
                    batch,
                    organizationIds,
                    ...(sourceDevices.length ? {sourceDevices, receipt} : {})
                });
            } catch (error) {
                if (!receipt) throw error;
                await deps.writePostgres(
                    batch,
                    sourceDevices,
                    batch.p_id.map(() => `${receipt.batchId}.0`)
                );
            }
            return;
        }
        await deps.writePostgres(batch, sourceDevices);
    }

    public async projectPersistedStatusBatch(
        batch: StatusBatch,
        context: {
            sourceDevices: readonly StatusSourceDevice[];
            legacySourceMetadata: boolean;
            redisFirst?: boolean;
        } = {sourceDevices: [], legacySourceMetadata: true}
    ): Promise<void> {
        const entries = persistedStatusEntries(batch, context.sourceDevices);
        if (entries.length === 0) return;

        const [projection, bluetooth] = await Promise.all([
            projectStatusBatch(entries),
            recordBluetoothGatewayStatusBatch(entries, {context})
        ]);
        const bluetoothStatusBatch = bluetoothProjectedStatusBatch(
            bluetooth.statusRows
        );
        if (bluetoothStatusBatch) {
            await this.routeProjectedBluetoothStatus(
                bluetoothStatusBatch,
                bluetooth.organizationIds,
                context.redisFirst,
                undefined,
                bluetooth.statusRows.map((row) => ({
                    deviceListId: row.deviceListId,
                    externalId: row.externalId,
                    organizationId: row.organizationId
                }))
            );
        }
        const projected =
            projection.projected +
            bluetooth.recorded +
            bluetooth.statusRows.length;
        if (projected > 0) {
            this.observabilityRecorder.incrementCounter(
                'virtual_projection_rows',
                projected
            );
        }
        await captureVirtualSensorHistory(
            batch,
            context.sourceDevices,
            this.observabilityRecorder
        );
    }
}

/**
 * Sends classified virtual-component readings to the forever sensor rollup.
 *
 * This runs off the persisted batch rather than the ingest loop so the reading
 * is only kept once PostgreSQL has already accepted it as status, and so the
 * rollup never sees a value that the 24-hour tier rejected.
 */
async function captureVirtualSensorHistory(
    batch: StatusBatch,
    sourceDevices: readonly StatusSourceDevice[],
    recorder: ObservabilityRecorder
): Promise<void> {
    if (!tuning.virtualCapture.rollup) return;
    const shellyIdByDeviceListId = new Map(
        sourceDevices.map((d) => [d.deviceListId, d.externalId])
    );
    const entries: VirtualStatusEntry[] = [];
    for (let i = 0; i < batch.p_ts.length; i++) {
        entries.push({
            deviceListId: batch.p_id[i] as number,
            organizationId: sourceDevices.find(
                (source) => source.deviceListId === batch.p_id[i]
            )?.organizationId,
            field: batch.p_field[i] as string,
            value: batch.p_value[i],
            previousValue: batch.p_prev_value[i],
            // Sensor and energy tiers store whole seconds; status rows keep ms.
            ts: Math.round(batch.p_ts[i] as number)
        });
    }
    const {rows, events, counters, operationalMetrics, rejected} =
        virtualNumericRows(
            entries,
            deviceConfigResolver(shellyIdByDeviceListId)
        );
    for (const [reason, count] of rejected) {
        recorder.incrementCounter(`virtual_sensor_rejected_${reason}`, count);
    }
    enqueueVirtualCounters(counters, recorder);
    enqueueVirtualOperationalMetrics(operationalMetrics, recorder);
    if (rows.length === 0 && events.length === 0) return;
    recorder.incrementCounter(
        'virtual_sensor_rows_captured',
        rows.length + events.length
    );
    await captureSensorRows(
        {numeric: rows, events},
        {callDb: PostgresProvider.rawCall}
    );
}

function enqueueVirtualOperationalMetrics(
    metrics: readonly VirtualOperationalMetricRow[],
    recorder: ObservabilityRecorder
): void {
    for (const metric of metrics) {
        enqueueEmStatsRow({
            deviceId: metric.deviceId,
            organizationId: metric.organizationId,
            tag: metric.tag,
            domain: 'unspecified',
            phase: 'z',
            channel: metric.channel,
            ts: metric.ts,
            value: metric.value,
            isDelta: false
        });
        recorder.incrementCounter('virtual_operational_rows_captured');
    }
}

/**
 * Ages each cumulative meter reading into the increase since the last one and
 * hands it to the energy pipeline, which is where reset-safe counters already
 * live. `positiveDelta` is the pipeline's own rule, reused rather than repeated:
 * a first reading and a counter reset both yield nothing, so a meter the user
 * zeroes never books a negative or a spike.
 *
 * `domain` stays `unspecified` on purpose. The database derives the commodity
 * from the tag, and a volume tag already resolves to water there, so naming a
 * domain here would only invent a second, competing answer.
 */
function enqueueVirtualCounters(
    counters: readonly VirtualCounterRow[],
    recorder: ObservabilityRecorder
): void {
    for (const counter of counters) {
        if (typeof counter.previousTotal !== 'number') continue;
        const delta = positiveDelta(counter.total, counter.previousTotal);
        if (delta === null) continue;
        enqueueEmStatsRow({
            deviceId: counter.deviceId,
            organizationId: counter.organizationId,
            tag: counter.tag,
            domain: 'unspecified',
            phase: 'z',
            channel: counter.channel,
            ts: counter.ts,
            value: delta,
            isDelta: true
        });
        recorder.incrementCounter('virtual_counter_rows_captured');
    }
}
