import type {EnergyStatsRow} from '../../public/types/energy.statsRow.types';

// Stored sums add rounded doubles, so values may differ in the last bits: 1e-12 of the value, the pricing fold's tolerance.
const RELATIVE_TOLERANCE = 1e-12;

/** Same rows in the same order, values equal to a relative 1e-12. */
export function sameStatsRows(
    a: readonly EnergyStatsRow[],
    b: readonly EnergyStatsRow[]
): boolean {
    if (a.length !== b.length) return false;
    return a.every((x, i) => {
        const y = b[i];
        return (
            new Date(x.bucket).getTime() === new Date(y.bucket).getTime() &&
            x.device === y.device &&
            x.tag === y.tag &&
            x.domain === y.domain &&
            sameValue(x.agg_value, y.agg_value)
        );
    });
}

function sameValue(x: number | null, y: number | null): boolean {
    if (x === null || y === null) return x === y;
    return (
        Math.abs(x - y) <=
        RELATIVE_TOLERANCE * Math.max(1, Math.abs(x), Math.abs(y))
    );
}
