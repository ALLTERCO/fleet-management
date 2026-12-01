// The energy report's window narrowed to the stretch its quantity data really covers:
// no I/O, no state.

import {inferPriorWindow} from './periodDeltas';

import type {QuantityCoverageInterval} from '../../../public/types/reports.coverage.types';
import type {EnergyReportRange} from './reportsEnergyReportRange.util';

export function measuredEnergyRange(
    requested: EnergyReportRange,
    coverage: QuantityCoverageInterval
): EnergyReportRange {
    if (coverage.status === 'complete') return requested;
    const {priorFrom, priorTo} = inferPriorWindow({
        from: coverage.coveredFrom,
        to: coverage.coveredTo
    });
    return {
        fromDate: coverage.coveredFrom,
        toDate: coverage.coveredTo,
        priorFrom,
        priorTo
    };
}
