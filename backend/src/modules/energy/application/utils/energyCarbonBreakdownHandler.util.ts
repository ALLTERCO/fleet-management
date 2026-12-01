import {
    type CarbonBreakdownFactorRef,
    type CarbonBreakdownStatus,
    type CarbonBreakdownValue,
    type EmissionFactorSpec
} from '@contracts/carbon.js';

import {quantityMetric} from './report/tariffQuantity.utils';

export function carbonQuantityMetric() {
    const metric = quantityMetric('electricity', 'kWh');
    if (metric === null) {
        throw new Error(
            'the electricity/kWh carbon quantity metric is missing'
        );
    }
    return metric;
}

function roundSix(value: number): number {
    return +value.toFixed(6);
}

export function valueFrom(input: {
    quantityKWh: number;
    coveredQuantityKWh: number;
    uncoveredQuantityKWh: number;
    coveredImpactKgCO2e: number;
    factorKeys: Iterable<string>;
}): CarbonBreakdownValue {
    const quantityKWh = roundSix(input.quantityKWh);
    const coveredQuantityKWh = roundSix(input.coveredQuantityKWh);
    const uncoveredQuantityKWh = roundSix(input.uncoveredQuantityKWh);
    const coveredImpactKgCO2e = roundSix(input.coveredImpactKgCO2e);
    const status: CarbonBreakdownStatus =
        uncoveredQuantityKWh <= 1e-9
            ? 'complete'
            : coveredQuantityKWh > 1e-9
              ? 'partial'
              : 'unconfigured';
    const projectImpactKgCO2e =
        status === 'complete' ? coveredImpactKgCO2e : null;
    return {
        status,
        quantityKWh,
        coveredQuantityKWh,
        uncoveredQuantityKWh,
        projectImpactKgCO2e,
        coveredImpactKgCO2e,
        scope2KgCO2e: projectImpactKgCO2e,
        factorKeys: [...new Set(input.factorKeys)].sort()
    };
}

function factorKey(input: {
    source: CarbonBreakdownFactorRef['source'];
    id: number | null;
    revision: number | null;
    region: string;
    sourceReference: string;
}): string {
    return [
        input.source,
        input.region,
        input.id ?? 'none',
        input.revision ?? 'none',
        input.sourceReference
    ].join(':');
}

export function storedFactorRef(
    factor: Required<EmissionFactorSpec>
): CarbonBreakdownFactorRef {
    const key = factorKey({
        source: 'factor_store',
        id: factor.id,
        revision: factor.revision,
        region: factor.region,
        sourceReference: factor.sourceReference
    });
    return {
        key,
        id: factor.id,
        region: factor.region,
        factorKgPerUnit: factor.factorKgPerUnit,
        source: 'factor_store',
        sourceReference: factor.sourceReference,
        revision: factor.revision,
        effectiveFrom: factor.effectiveFrom,
        effectiveTo: factor.effectiveTo,
        accountingBasis: 'location_based',
        emissionsScope: 'scope2'
    };
}

export function constantFactorRef(input: {
    source: 'dashboard_override' | 'deployment_default';
    region: string;
    factorKgPerUnit: number;
    sourceReference: string;
}): CarbonBreakdownFactorRef {
    const key = factorKey({...input, id: null, revision: null});
    return {
        key,
        id: null,
        region: input.region,
        factorKgPerUnit: input.factorKgPerUnit,
        source: input.source,
        sourceReference: input.sourceReference,
        revision: null,
        effectiveFrom: null,
        effectiveTo: null,
        accountingBasis: 'location_based',
        emissionsScope: 'scope2'
    };
}

export function selectStoredFactor(
    factors: readonly Required<EmissionFactorSpec>[],
    region: string,
    at: number
): Required<EmissionFactorSpec> | null {
    return (
        factors
            .filter((factor) => {
                const start = new Date(factor.effectiveFrom).getTime();
                const end =
                    factor.effectiveTo === null
                        ? Number.POSITIVE_INFINITY
                        : new Date(factor.effectiveTo).getTime();
                return (
                    (factor.region === region || factor.region === 'global') &&
                    start <= at &&
                    at < end
                );
            })
            .sort((a, b) => {
                const exact =
                    Number(b.region === region) - Number(a.region === region);
                if (exact !== 0) return exact;
                const effective =
                    new Date(b.effectiveFrom).getTime() -
                    new Date(a.effectiveFrom).getTime();
                if (effective !== 0) return effective;
                if (b.revision !== a.revision) return b.revision - a.revision;
                return b.id - a.id;
            })[0] ?? null
    );
}

export function bucketForTimestamp(
    timestamp: string,
    starts: readonly string[]
): string | null {
    const target = new Date(timestamp).getTime();
    let match: string | null = null;
    for (const start of starts) {
        if (new Date(start).getTime() > target) break;
        match = start;
    }
    return match;
}

export function chunks<T>(items: readonly T[], size: number): T[][] {
    const out: T[][] = [];
    for (let index = 0; index < items.length; index += size) {
        out.push(items.slice(index, index + size));
    }
    return out;
}
