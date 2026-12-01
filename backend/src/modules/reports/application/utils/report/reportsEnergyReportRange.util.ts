// The energy report's window (with its prior window) and its length in days:
// no I/O, no state.

import {DAY_MS} from '../../../../../platform/shared/utils/timeUnits';

export interface EnergyReportRange {
    fromDate: Date;
    toDate: Date;
    priorFrom: Date;
    priorTo: Date;
}

export function periodDays(
    input: Pick<EnergyReportRange, 'fromDate' | 'toDate'>
): number {
    return Math.max(
        1,
        (input.toDate.getTime() - input.fromDate.getTime()) / DAY_MS
    );
}
