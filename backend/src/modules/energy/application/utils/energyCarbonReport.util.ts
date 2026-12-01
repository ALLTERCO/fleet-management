/** Pure kWh x g/kWh to kg CO2e plus equivalents; default EU-mix factor, per-org override */
import {
    G_CO2_PER_KM_DRIVEN,
    KG_CO2_ABSORBED_PER_TREE_PER_YEAR
} from './energyCarbon.util';
import {computeCarbonAccounting} from './energyCarbonAccounting.util';

import type {CarbonResult} from '../types/energyCarbon.types';
import type {CarbonInput} from '../types/energyCarbonReport.types';

export function computeCarbon({kwh, factorGPerKWh}: CarbonInput): CarbonResult {
    if (
        !Number.isFinite(kwh) ||
        kwh <= 0 ||
        !Number.isFinite(factorGPerKWh) ||
        factorGPerKWh <= 0
    ) {
        return {kgCO2: 0, equivalents: {kmDriven: 0, treesYear: 0}};
    }
    const accounted = computeCarbonAccounting({
        quantity: kwh,
        factor: {
            id: null,
            factorKgPerUnit: factorGPerKWh / 1000,
            source: 'deployment_default',
            sourceReference: 'legacy:g-per-kwh',
            revision: null,
            accountingBasis: 'location_based',
            emissionsScope: 'scope2'
        }
    });
    const grams = accounted.projectImpactKgCO2e * 1000;
    const kgCO2 = +accounted.projectImpactKgCO2e.toFixed(2);
    const kmDriven = +(grams / G_CO2_PER_KM_DRIVEN).toFixed(0);
    const treesYear = +(kgCO2 / KG_CO2_ABSORBED_PER_TREE_PER_YEAR).toFixed(2);
    return {kgCO2, equivalents: {kmDriven, treesYear}};
}
