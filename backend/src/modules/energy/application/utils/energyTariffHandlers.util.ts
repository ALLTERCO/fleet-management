import {isSupportedCurrency} from '@contracts/_currency.js';
import {
    TARIFF_FIELD_ERROR_CODES,
    type TariffPriceComponentSpec,
    type TariffSpec
} from '@contracts/tariff.js';
import RpcError from '@platform/rpc/types/RpcError.js';
import {DomainError} from '@platform/shared/errors/domainError';

import {
    tariffBilledUnit,
    tariffCommodity,
    tariffQuantityMetric
} from './report/tariffQuantity.utils';

import type {FieldError} from '@contracts/errors.js';
import type {
    TariffSenderCapabilities,
    WindowTimes
} from '../types/energyTariffHandlersTariff.types';

export function requireOrg(sender: TariffSenderCapabilities): string {
    const org = sender.getOrganizationId();
    if (!org) throw RpcError.Unauthorized();
    return org;
}

export function assertValidCurrency(spec: TariffSpec): void {
    if (!isSupportedCurrency(spec.currency)) {
        throw DomainError.invalidParams(
            `currency '${spec.currency}' is not a supported ISO 4217 code`
        );
    }
}

export function assertValidContract(spec: TariffSpec): void {
    if (
        spec.effectiveFrom &&
        spec.effectiveTo &&
        spec.effectiveFrom > spec.effectiveTo
    ) {
        throw DomainError.invalidParams(
            'effectiveFrom must be on or before effectiveTo'
        );
    }
    const demand = spec.demand;
    if (!demand) return;
    if (demand.seasons.length === 0) {
        throw DomainError.invalidParams(
            'demand.seasons must cover the demand charging periods'
        );
    }
}

const QUARTER_HOUR_TIME = /:(00|15|30|45)$/;

function offStepTimes(
    prefix: string,
    seasons: readonly {windows: readonly WindowTimes[]}[]
): FieldError[] {
    return seasons.flatMap((season, si) =>
        season.windows.flatMap((window, wi) =>
            (['startTime', 'endTime'] as const)
                .filter((key) => !QUARTER_HOUR_TIME.test(window[key]))
                .map((key) => ({
                    field: `${prefix}[${si}].windows[${wi}].${key}`,
                    error: 'must be :00, :15, :30 or :45',
                    code: TARIFF_FIELD_ERROR_CODES.WindowTimeOffStep
                }))
        )
    );
}

// Cost is per 15-minute block so window edges must align; never rounded (changes the bill)
export function assertQuarterHourWindows(spec: TariffSpec): void {
    const fieldErrors = [
        ...offStepTimes('seasons', spec.seasons),
        ...offStepTimes('demand.seasons', spec.demand?.seasons ?? [])
    ];
    if (fieldErrors.length === 0) return;
    throw DomainError.invalidParams(
        'tariff window times must be on :00, :15, :30 or :45',
        fieldErrors
    );
}

export function assertValidCommodityUnit(spec: TariffSpec): void {
    const commodity = tariffCommodity(spec);
    const billedUnit = tariffBilledUnit(spec);
    if (!tariffQuantityMetric(spec)) {
        throw DomainError.invalidParams(
            `billedUnit '${billedUnit}' is not supported for commodity '${commodity}'`
        );
    }
    if (spec.blocks && spec.blocks.unit !== billedUnit) {
        throw DomainError.invalidParams(
            `blocks.unit '${spec.blocks.unit}' must equal billedUnit '${billedUnit}'`
        );
    }
    if (spec.blocks && tariffQuantityMetric(spec)?.requiresConversion) {
        throw DomainError.invalidParams(
            'converted gas tariffs cannot use period blocks until converted history is available'
        );
    }
    if (commodity !== 'electricity' && (spec.demand || spec.demandRate)) {
        throw DomainError.invalidParams(
            'demand charges currently require commodity electricity'
        );
    }
}

/** Cross-rule checks that JSON Schema cannot express. */
export function assertValidTaxes(spec: TariffSpec): void {
    if (spec.taxes == null) return;
    const priorCodes = new Set<string>();
    for (const [index, tax] of spec.taxes.entries()) {
        const position = `taxes[${index}]`;
        if (tax.name.trim().length === 0) {
            throw DomainError.invalidParams(
                `${position}.name must not be blank`
            );
        }
        if (priorCodes.has(tax.code)) {
            throw DomainError.invalidParams(
                `${position}.code '${tax.code}' must be unique`
            );
        }
        if (!tax.exempt && tax.ratePct > 0 && tax.appliesTo.length === 0) {
            throw DomainError.invalidParams(
                `${position}.appliesTo must contain at least one charge basis for an active tax`
            );
        }
        if (tax.calculation === 'inclusive' && tax.exempt) {
            throw DomainError.invalidParams(
                `${position} cannot be both inclusive and exempt; exempt rules must be exclusive`
            );
        }
        if (
            tax.calculation === 'inclusive' &&
            (tax.compoundOn?.length ?? 0) > 0
        ) {
            throw DomainError.invalidParams(
                `${position}.compoundOn must be empty for an inclusive tax`
            );
        }
        for (const compoundCode of tax.compoundOn ?? []) {
            if (!priorCodes.has(compoundCode)) {
                throw DomainError.invalidParams(
                    `${position}.compoundOn '${compoundCode}' must reference an earlier tax code`
                );
            }
        }
        priorCodes.add(tax.code);
    }
}

export const COMPONENT_BASIS_BY_TYPE: Record<
    TariffPriceComponentSpec['chargeType'],
    TariffPriceComponentSpec['basis']
> = {
    per_unit: 'consumption',
    fixed_day: 'standing',
    fixed_month: 'standing',
    percentage: 'subtotal',
    minimum: 'subtotal'
};
