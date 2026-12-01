// Keeps device_sensor.numeric_1h, numeric_1d and numeric_1mo current. The
// threshold moves one closed UTC day at a time from the oldest stored day; the
// seed logs each moved day's device-days, and logged device-days are rebuilt in
// batches until the log is empty. Reads stay exact meanwhile: a device with a
// logged day reads its 15-minute rows.

const DAY_MS = 86_400_000;
// Writers queue behind the waiting move, so it gives up fast; the run retries next minute.
const LOCK_TIMEOUT_MS = 250;
const LOCK_NOT_AVAILABLE = '55P03';

export type SensorTotalsDbCall = (
    method: string,
    params: Record<string, unknown>
) => Promise<{rows?: unknown[]} | null | undefined>;

export interface SensorTotalsJobDeps {
    callDb: SensorTotalsDbCall;
    batchDeviceDays: number;
    /** Checked before every step: false ends the run (time budget, lost lease). */
    keepGoing: () => boolean;
}

export interface SensorTotalsRun {
    completeToMs: number | null;
    rowsWritten: number;
}

interface Status {
    threshold: Date | null;
    complete_to: Date | null;
}

interface LogPair {
    ids: string[];
    device: number;
    day: string;
}

export async function runSensorTotalsJob(
    nowMs: number,
    deps: SensorTotalsJobDeps
): Promise<SensorTotalsRun> {
    // Only closed UTC days are stored; the open day reads the 15-minute rows.
    const target = nowMs - (nowMs % DAY_MS);
    let rowsWritten = 0;
    let mark = await readStatus(deps);
    while (deps.keepGoing()) {
        const threshold = mark.threshold?.getTime() ?? null;
        // A restart between a move and its seed seeds here, before any later move.
        if (
            threshold !== null &&
            (mark.complete_to?.getTime() ?? 0) < threshold
        ) {
            await deps.callDb('device_sensor.fn_numeric_total_seed', {});
        } else {
            const logs = ((
                await deps.callDb('device_sensor.fn_numeric_total_log_batch', {
                    p_limit: deps.batchDeviceDays
                })
            )?.rows ?? []) as LogPair[];
            if (logs.length > 0) {
                const rebuilt = await deps.callDb(
                    'device_sensor.fn_numeric_total_rebuild',
                    {
                        p_devices: logs.map((pair) => pair.device),
                        p_days: logs.map((pair) => pair.day),
                        p_log_ids: logs.flatMap((pair) => pair.ids)
                    }
                );
                rowsWritten += Number(
                    (rebuilt?.rows?.[0] as {rows_written?: number} | undefined)
                        ?.rows_written ?? 0
                );
            } else {
                if (threshold !== null && threshold >= target) break;
                try {
                    await deps.callDb('device_sensor.fn_numeric_total_move', {
                        p_threshold: new Date(
                            threshold === null ? target : threshold + DAY_MS
                        ),
                        p_lock_timeout_ms: LOCK_TIMEOUT_MS
                    });
                } catch (err) {
                    if (sqlState(err) === LOCK_NOT_AVAILABLE) break;
                    throw err;
                }
            }
        }
        mark = await readStatus(deps);
    }
    return {completeToMs: mark.complete_to?.getTime() ?? null, rowsWritten};
}

async function readStatus(deps: SensorTotalsJobDeps): Promise<Status> {
    const result = await deps.callDb(
        'device_sensor.fn_numeric_total_status',
        {}
    );
    const mark = result?.rows?.[0] as Status | undefined;
    if (!mark)
        throw new Error('device_sensor.numeric_total_watermark has no row');
    return mark;
}

function sqlState(err: unknown): string | undefined {
    return typeof err === 'object' &&
        err !== null &&
        'code' in err &&
        typeof err.code === 'string'
        ? err.code
        : undefined;
}
