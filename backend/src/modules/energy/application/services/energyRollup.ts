// SQL commits raw rows, bookmarks and rollup work together; worker owns the projection

import {DeviceConnectionFenceFacade} from '@modules/device-connection/public/facade/deviceConnection.fence.facade';
import {Injectable} from '@nestjs/common';
import {envInt} from '@platform/config/envReader';
import {tuning} from '@platform/config/tuning';
import {noteLiveWrite} from '@platform/observability/services/liveWriteLatency';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {getLogger} from '@platform/shared/services/logging/logger';

import {METRIC} from '../types/energyMetrics.types';
import {deviceGapColumns} from '../utils/energyRollupServices.util';
import {EnergyRevision} from './energyRevision';

import type {EmStatsBatch} from '../types/energyEmStatsQueue.types';
import type {EmSyncCursor} from '../types/energyEmSyncCoalescer.types';
import type {CallDb, EmRollupTiming} from '../types/energyRollupServices.types';

export interface EmStatsAppendDeps {
    callDb: CallDb;
    /** Defaults to the tuned FM_EM_ROLLUP_* values. */
    rollupTiming?: EmRollupTiming;
}

function rollupTiming(deps: EmStatsAppendDeps): EmRollupTiming {
    return (
        deps.rollupTiming ?? {
            closeGraceMs: tuning.energy.rollupCloseGraceMs,
            lateDebounceMs: tuning.energy.rollupLateDebounceMs
        }
    );
}

/** What EnergyRollup offers its takers. */
interface EnergyRollupContract
    extends Pick<
        EnergyRollup,
        'appendEmStats' | 'appendEmStatsSyncedBatch' | 'appendEmStatsSynced'
    > {}

@Injectable()
export class EnergyRollup implements EnergyRollupContract {
    private static readonly WRITE_SLOW_MS = envInt(
        'FM_EMDATA_WRITE_SLOW_MS',
        2_000
    );

    private readonly logger = getLogger('energyRollup');

    public constructor(
        private readonly energyRevision: EnergyRevision,
        private readonly connectionFence: DeviceConnectionFenceFacade,
        private readonly recorder: ObservabilityRecorder
    ) {}

    private recordWrite(source: string, rows: number, started: number): void {
        const elapsedMs = performance.now() - started;
        // Live and pushed records are live work; pulled history is what the brake slows.
        if (source !== 'em_history') noteLiveWrite('em', elapsedMs);
        this.recorder.setGauge(METRIC.emStatsWriteLastMs, elapsedMs);
        this.recorder.setGauge(METRIC.emRawIngestBatchSize, rows);
        this.recorder.setGauge(
            METRIC.emRawIngestRowsPerSecond,
            elapsedMs > 0 ? (rows * 1_000) / elapsedMs : rows
        );
        if (elapsedMs < EnergyRollup.WRITE_SLOW_MS) return;
        this.recorder.incrementCounter(METRIC.emStatsWriteSlow);
        this.logger.warn(
            'slow em raw write source=%s rows=%d ms=%d',
            source,
            rows,
            Math.round(elapsedMs)
        );
    }

    async appendEmStats(
        batch: EmStatsBatch,
        deps: EmStatsAppendDeps
    ): Promise<void> {
        const started = performance.now();
        await deps.callDb(
            'device_em.fn_append_stats_dirty_count_organization_fenced',
            {
                ...batch,
                p_organization_id:
                    batch.p_organization_id ?? batch.p_device.map(() => null)
            }
        );
        this.recordWrite('live', batch.p_device.length, started);
        await this.energyRevision.noteEnergyRows(batch.p_device, batch.p_ts);
    }

    async appendEmStatsSyncedBatch(
        batch: EmStatsBatch,
        cursors: readonly EmSyncCursor[],
        deps: EmStatsAppendDeps
    ): Promise<void> {
        if (cursors.length === 0) return;
        const started = performance.now();
        const claims = cursors.filter((cursor) => cursor.origin !== 'push');
        const timing = rollupTiming(deps);
        // The wrapper checks owners per device, so the per-row owners are not sent.
        const {p_organization_id: _rowOwners, ...rows} = batch;
        const owners = [...new Set(batch.p_device)];
        const params = {
            ...rows,
            p_period: batch.p_period ?? null,
            p_sync_device: claims.map((cursor) => cursor.device),
            p_sync_organization_id: claims.map(
                (cursor) => cursor.organizationId ?? null
            ),
            p_owner_device: owners,
            p_owner_organization_id: owners.map(
                (device) =>
                    cursors.find((cursor) => cursor.device === device)
                        ?.organizationId ?? null
            ),
            p_sync_created: claims.map((cursor) => cursor.created),
            p_sync_channel: claims.map((cursor) => cursor.channel),
            ...deviceGapColumns(cursors),
            p_close_grace_ms: timing.closeGraceMs,
            p_late_debounce_ms: timing.lateDebounceMs
        };
        // Meter records are device facts: late ones within the grace are kept.
        const result = (await deps.callDb(
            'device_em.fn_append_stats_synced_batch_v7_owner_fenced',
            {
                ...params,
                ...this.connectionFence.fenceColumns(
                    cursors.map((cursor) => ({
                        device: cursor.device,
                        fence: cursor.fence
                    }))
                ),
                ...this.connectionFence.fenceParams()
            }
        )) as {rows?: Record<string, unknown>[]} | undefined;
        this.connectionFence.settleFencedWrite(
            'em_sync',
            this.connectionFence.readFencedWrite(result?.rows?.[0])
        );
        this.recordWrite(
            claims.length === 0 ? 'em_sync' : 'em_history',
            batch.p_device.length,
            started
        );
        await this.energyRevision.noteEnergyRows(batch.p_device, batch.p_ts);
    }

    appendEmStatsSynced(
        batch: EmStatsBatch,
        cursor: EmSyncCursor,
        deps: EmStatsAppendDeps
    ): Promise<void> {
        return this.appendEmStatsSyncedBatch(batch, [cursor], deps);
    }
}
