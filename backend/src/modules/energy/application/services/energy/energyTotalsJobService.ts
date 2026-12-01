// Threshold moves one closed UTC day at a time; logged device-days rebuild until empty

import {Injectable} from '@nestjs/common';
import {EM_SYNC_DOWNLOAD_STALE_SECONDS} from '@platform/config/energy';
import {getLogger} from '@platform/shared/services/logging/logger';

import {
    DAY_MS,
    readStatus,
    sqlState,
    utcDayStart
} from '../../utils/energyTotalsJob.util';
import {storedEdgeMs} from './costDayJobService';

import type {EmSyncDownload} from '@platform/redis/ports';
import type {EnergyTotalsJobDeps} from '../../types/energyTotalsJobService.types';

// Writers queue behind the waiting move, so it gives up fast; the run retries next minute.
const LOCK_TIMEOUT_MS = 250;
const LOCK_NOT_AVAILABLE = '55P03';
const OLDEST_BUCKET_SQL =
    'SELECT bucket FROM device_em.energy_15min WHERE bucket >= $1 ORDER BY bucket LIMIT 1';

interface EnergyTotalsRun {
    completeToMs: number | null;
    rowsWritten: number;
    logRows: number;
}

interface LogPair {
    ids: string[];
    device: number;
    day: string;
}

/** What the energy totals job offers: one catch-up run of the stored totals. */
interface EnergyTotalsJob {
    runEnergyTotalsJob(
        nowMs: number,
        deps: EnergyTotalsJobDeps
    ): Promise<EnergyTotalsRun>;
}

/** Energy totals job: one catch-up run of the stored totals per call. */
@Injectable()
export class EnergyTotalsJobService implements EnergyTotalsJob {
    private readonly logger = getLogger('EnergyTotalsJob');

    public async runEnergyTotalsJob(
        nowMs: number,
        deps: EnergyTotalsJobDeps
    ): Promise<EnergyTotalsRun> {
        const horizonFrom = utcDayStart(nowMs) - deps.horizonDays * DAY_MS;
        let mark = await readStatus(deps);
        if (mark.stored_from === null) {
            const [oldest] = await deps.query<{bucket: Date}>(
                OLDEST_BUCKET_SQL,
                [new Date(horizonFrom)]
            );
            await deps.callDb('device_em.fn_energy_total_start', {
                p_stored_from: new Date(
                    utcDayStart(oldest?.bucket.getTime() ?? storedEdgeMs(nowMs))
                )
            });
            mark = await readStatus(deps);
        }
        // Only closed UTC days are stored; the open day reads the 15-minute rows.
        const target = utcDayStart(storedEdgeMs(nowMs));
        const held = await this.heldDownloads(nowMs, deps);
        let rowsWritten = 0;
        let seededTo: number | null = null;
        while (deps.keepGoing()) {
            if (!mark.threshold)
                throw new Error('energy totals have no threshold');
            const threshold = mark.threshold.getTime();
            const result = await deps.callDb(
                'device_em.fn_energy_total_log_batch',
                {
                    p_limit: deps.batchDeviceDays,
                    p_held_devices: held.devices,
                    p_held_to: held.to
                }
            );
            const logs = (result?.rows ?? []) as LogPair[];
            if (
                logs.length === 0 &&
                (mark.complete_to?.getTime() ?? 0) >= threshold
            ) {
                if (threshold >= target) {
                    // Newer days first; the step's logged day is rebuilt by the passes after it.
                    const step = await deps.callDb(
                        'device_em.fn_energy_total_backfill',
                        {p_horizon: new Date(horizonFrom)}
                    );
                    const moved = (
                        step?.rows?.[0] as {moved?: boolean} | undefined
                    )?.moved;
                    if (moved !== true) break;
                    mark = await readStatus(deps);
                    continue;
                }
                try {
                    await deps.callDb(
                        'device_em.fn_energy_total_move_threshold',
                        {
                            p_threshold: new Date(threshold + DAY_MS),
                            p_lock_timeout_ms: LOCK_TIMEOUT_MS
                        }
                    );
                } catch (err) {
                    if (sqlState(err) === LOCK_NOT_AVAILABLE) break;
                    throw err;
                }
                mark = await readStatus(deps);
                continue;
            }
            // Seed before the move so a restart between the calls cannot skip a day
            const completeTo = mark.complete_to?.getTime() ?? threshold;
            if (completeTo < threshold && seededTo !== threshold) {
                await deps.callDb('device_em.fn_energy_total_seed', {
                    p_from: new Date(completeTo),
                    p_to: new Date(threshold)
                });
                seededTo = threshold;
                mark = await readStatus(deps);
                continue;
            }
            // Every bucket before the threshold is stored or logged, so complete_to may follow it.
            const rebuilt = await deps.callDb(
                'device_em.fn_energy_total_rebuild',
                {
                    p_devices: logs.map((pair) => pair.device),
                    p_days: logs.map((pair) => pair.day),
                    p_log_ids: logs.flatMap((pair) => pair.ids),
                    p_version: mark.version,
                    p_complete_to: new Date(threshold)
                }
            );
            const row = (rebuilt?.rows?.[0] ?? {}) as {
                committed?: boolean;
                rows_written?: number;
            };
            // A refused rebuild left the log as it was; the next pass reads the new version and retries.
            if (row.committed === true) rowsWritten += row.rows_written ?? 0;
            mark = await readStatus(deps);
        }
        return {
            completeToMs: mark.complete_to?.getTime() ?? null,
            rowsWritten,
            logRows: Number(mark.log_rows)
        };
    }

    // Days of these meters are still coming; an unreadable list holds nothing, so totals never wait on Redis.
    private async heldDownloads(
        nowMs: number,
        deps: EnergyTotalsJobDeps
    ): Promise<{devices: number[]; to: number[]}> {
        const held = {devices: [] as number[], to: [] as number[]};
        let downloads: ReadonlyMap<number, EmSyncDownload>;
        try {
            downloads = await deps.readDownloads();
        } catch (err) {
            this.logger.warn(
                'energy totals hold nothing, downloads unreadable',
                {err}
            );
            return held;
        }
        for (const [device, download] of downloads) {
            if (
                nowMs - download.movedAtMs >
                EM_SYNC_DOWNLOAD_STALE_SECONDS * 1000
            )
                continue;
            held.devices.push(device);
            held.to.push(download.toS);
        }
        return held;
    }
}
