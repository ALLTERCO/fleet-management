import {DomainError} from '@platform/shared/errors/domainError';

import {type GasConversionDisclosure} from '../../public/types/energy.gasConversion.types';

import type {Energy15minCostRow} from '../../public/types/energy.reportPricing.types';

export function mergeDisclosure(
    disclosures: Map<number, GasConversionDisclosure>,
    next: GasConversionDisclosure
): void {
    const prior = disclosures.get(next.profileId);
    if (!prior) {
        disclosures.set(next.profileId, next);
        return;
    }
    const values = new Map(
        [...prior.calorificValues, ...next.calorificValues].map((value) => [
            `${value.gasDay}|${value.id}|${value.revision}`,
            value
        ])
    );
    disclosures.set(next.profileId, {
        ...prior,
        calorificValues: [...values.values()].sort((left, right) =>
            left.gasDay.localeCompare(right.gasDay)
        )
    });
}

export function requiredConverted(
    values: ReadonlyMap<Energy15minCostRow, Energy15minCostRow>,
    row: Energy15minCostRow
): Energy15minCostRow {
    const value = values.get(row);
    if (value === undefined)
        throw unavailable(
            `Gas row ${pointBucketKey(row, 'consumption')} was not converted.`
        );
    return value;
}

export function requiredLookup(
    values: ReadonlyMap<string, number>,
    key: string,
    storedValue: number,
    grain: string
): number {
    const value = values.get(key);
    if (value !== undefined) return value;
    if (Math.abs(storedValue) <= 1e-12) return 0;
    throw unavailable(
        `Gas ${grain} ${key} has recorded volume but no converted billed quantity.`
    );
}

export function pointKey(device: number, channel: number): string {
    return `${device}|${channel}`;
}

export function pointBucketKey(
    input: {
        device: number;
        channel: number;
        bucket: Date | string;
    },
    direction: 'consumption' | 'returned'
): string {
    return `${input.device}|${input.channel}|${new Date(input.bucket).getTime()}|${direction}`;
}

export function unavailable(message: string): DomainError {
    return new DomainError('ValidationFailed', {
        message,
        field: 'gasConversion'
    });
}
