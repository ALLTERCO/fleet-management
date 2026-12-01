import {DomainError} from '@platform/shared/errors/domainError';

import type {TariffPriceComponentSpec} from '@contracts/tariff';

export function assertComponentOrder(
    component: TariffPriceComponentSpec,
    priorCodes: ReadonlySet<string>,
    sequences: ReadonlySet<number>
): void {
    if (sequences.has(component.sequence)) {
        throw invalid(`Duplicate component sequence ${component.sequence}.`);
    }
    for (const code of component.appliesTo ?? []) {
        if (!priorCodes.has(code)) {
            throw invalid(
                `Component '${component.code}' references '${code}', which is not an earlier bill line.`
            );
        }
    }
}

export function assertBasis(component: TariffPriceComponentSpec): void {
    const expected: Record<
        TariffPriceComponentSpec['chargeType'],
        TariffPriceComponentSpec['basis']
    > = {
        per_unit: 'consumption',
        fixed_day: 'standing',
        fixed_month: 'standing',
        percentage: 'subtotal',
        minimum: 'subtotal'
    };
    if (component.basis !== expected[component.chargeType]) {
        throw invalid(
            `Component '${component.code}' with type '${component.chargeType}' must use basis '${expected[component.chargeType]}'.`
        );
    }
}

export function round(value: number, digits: number): number {
    return +value.toFixed(digits);
}

export function invalid(message: string): DomainError {
    return new DomainError('ValidationFailed', {
        message,
        field: 'tariff.components'
    });
}
