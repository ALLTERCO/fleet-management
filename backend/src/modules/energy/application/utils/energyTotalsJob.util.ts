import type {Status} from '../types/energyTotalsJob.types';
import type {EnergyTotalsJobDeps} from '../types/energyTotalsJobService.types';

export const DAY_MS = 86_400_000;

export async function readStatus(deps: EnergyTotalsJobDeps): Promise<Status> {
    const result = await deps.callDb('device_em.fn_energy_total_status', {});
    const mark = result?.rows?.[0] as Status | undefined;
    if (!mark) throw new Error('device_em.energy_total_watermark has no row');
    return mark;
}

export function utcDayStart(ms: number): number {
    return ms - (ms % DAY_MS);
}

export function sqlState(err: unknown): string | undefined {
    return typeof err === 'object' &&
        err !== null &&
        'code' in err &&
        typeof err.code === 'string'
        ? err.code
        : undefined;
}
