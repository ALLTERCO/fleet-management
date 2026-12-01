import type {
    CallDb,
    EmCompletenessSweepDeps,
    MeterChannel
} from '../types/energyEmCompleteness.types';
import type {CompletenessFinding} from '../types/energyEmCompletenessService.types';

function seconds(ms: number): string {
    return `${Math.floor(ms / 1000)} seconds`;
}

export function rowsOf<T>(result: unknown): T[] {
    return ((result as {rows?: T[]} | null | undefined)?.rows ?? []) as T[];
}

export async function listChannels(callDb: CallDb): Promise<MeterChannel[]> {
    const rows = rowsOf<MeterChannel>(
        await callDb('device_em.fn_em_completeness_channels', {})
    );
    return rows.map((r) => ({
        device: Number(r.device),
        channel: Number(r.channel)
    }));
}

export async function checkChannel(
    target: MeterChannel,
    deps: EmCompletenessSweepDeps
): Promise<CompletenessFinding[]> {
    const {settings} = deps;
    return rowsOf<CompletenessFinding>(
        await deps.callDb('device_em.fn_em_completeness_check', {
            p_device: target.device,
            p_channel: target.channel,
            p_now: new Date(deps.nowMs).toISOString(),
            p_settle: seconds(settings.settleMs),
            p_max_span: seconds(settings.maxSpanMs),
            p_lookback: seconds(settings.counterLookbackMs),
            p_tolerance_pct: settings.counterTolerancePct
        })
    );
}
