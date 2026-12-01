// Keep measured import/export separate so Scope 2 is not cut by an unsupported estimate
import {computeCarbonAccounting} from './energyCarbonAccounting.util';

import type {CarbonSourceBreakdown} from '../types/energyCarbonSourceAttribution.types';
import type {CarbonSourceInput} from '../types/energyCarbonSourceAttributionReport.types';

const EMPTY: CarbonSourceBreakdown = {
    importedKWh: 0,
    exportedKWh: 0,
    scope2KgCO2: 0
};

export function computeCarbonSourceBreakdown(
    input: CarbonSourceInput
): CarbonSourceBreakdown {
    if (!isValid(input)) return EMPTY;
    const accounted = computeCarbonAccounting({
        quantity: input.totalImportedKWh,
        factor: {
            id: null,
            factorKgPerUnit: input.factorGPerKWh / 1000,
            source: 'deployment_default',
            sourceReference: 'legacy:g-per-kwh',
            revision: null,
            accountingBasis: 'location_based',
            emissionsScope: 'scope2'
        }
    });
    return {
        importedKWh: +input.totalImportedKWh.toFixed(3),
        exportedKWh: +input.totalExportedKWh.toFixed(3),
        scope2KgCO2: +(accounted.scope2KgCO2e ?? 0).toFixed(2)
    };
}

function isValid(input: CarbonSourceInput): boolean {
    if (!Number.isFinite(input.totalImportedKWh) || input.totalImportedKWh < 0)
        return false;
    if (!Number.isFinite(input.totalExportedKWh) || input.totalExportedKWh < 0)
        return false;
    if (!Number.isFinite(input.factorGPerKWh) || input.factorGPerKWh <= 0)
        return false;
    return true;
}
