import {isSupportedCurrency} from '@contracts/_currency.js';
import {
    CARBON_CALCULATE_PARAMS_SCHEMA,
    CARBON_LIST_PARAMS_SCHEMA,
    CARBON_PRICE_SPEC_SCHEMA,
    type CarbonCalculateParams,
    type CarbonListParams,
    type CarbonPriceSpec,
    EMISSION_FACTOR_SPEC_SCHEMA,
    type EmissionFactorSpec
} from '@contracts/carbon.js';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow.js';
import {DomainError} from '@platform/shared/errors/domainError';

import {computeCarbonAccounting} from '../../utils/energyCarbonAccounting.util.js';
import {
    assertCanonicalCommodityUnit,
    assertPeriod,
    assertText,
    requireOrg
} from '../../utils/energyCarbonHandlers.util';

import type {CarbonRepository} from '../../../adapters/repositories/carbonRepository.js';
import type {CarbonSenderCapabilities} from '../../types/energyCarbonHandlers.types';
import type {CarbonResolver} from '../report/carbonResolver.js';

export async function handleListEmissionFactors(
    rawParams: unknown,
    sender: CarbonSenderCapabilities,
    repo: CarbonRepository
) {
    const params = validateOrThrow<CarbonListParams>(
        rawParams ?? {},
        CARBON_LIST_PARAMS_SCHEMA
    );
    return repo.listFactors(requireOrg(sender), params);
}

export async function handleAddEmissionFactor(
    rawParams: unknown,
    sender: CarbonSenderCapabilities,
    repo: CarbonRepository
) {
    const spec = validateOrThrow<EmissionFactorSpec>(
        rawParams,
        EMISSION_FACTOR_SPEC_SCHEMA
    );
    assertPeriod(spec.effectiveFrom, spec.effectiveTo);
    assertText(spec.billedUnit, 'billedUnit');
    assertCanonicalCommodityUnit(spec.commodity, spec.billedUnit);
    assertText(spec.region, 'region');
    assertText(spec.sourceReference, 'sourceReference');
    if (spec.accountingBasis !== 'direct' && spec.emissionsScope !== 'scope2') {
        throw DomainError.invalidParams(
            'location-based and market-based factors must use scope2'
        );
    }
    if (spec.accountingBasis === 'direct' && spec.emissionsScope === 'scope2') {
        throw DomainError.invalidParams(
            'direct factors must use scope1 or scope3, not scope2'
        );
    }
    return {factor: await repo.addFactor(requireOrg(sender), spec)};
}

export async function handleListPrices(
    rawParams: unknown,
    sender: CarbonSenderCapabilities,
    repo: CarbonRepository
) {
    const params = validateOrThrow<CarbonListParams>(
        rawParams ?? {},
        CARBON_LIST_PARAMS_SCHEMA
    );
    return repo.listPrices(requireOrg(sender), params);
}

export async function handleAddPrice(
    rawParams: unknown,
    sender: CarbonSenderCapabilities,
    repo: CarbonRepository
) {
    const spec = validateOrThrow<CarbonPriceSpec>(
        rawParams,
        CARBON_PRICE_SPEC_SCHEMA
    );
    assertPeriod(spec.effectiveFrom, spec.effectiveTo);
    assertText(spec.name, 'name');
    assertText(spec.sourceReference, 'sourceReference');
    if (!isSupportedCurrency(spec.currency)) {
        throw DomainError.invalidParams(
            `currency '${spec.currency}' is not a supported ISO 4217 code`
        );
    }
    return {price: await repo.addPrice(requireOrg(sender), spec)};
}

export async function handleCalculate(
    rawParams: unknown,
    sender: CarbonSenderCapabilities,
    repo: CarbonRepository,
    resolver: CarbonResolver
) {
    const params = validateOrThrow<CarbonCalculateParams>(
        rawParams,
        CARBON_CALCULATE_PARAMS_SCHEMA
    );
    assertPeriod(params.from, params.to);
    assertCanonicalCommodityUnit(params.commodity, params.billedUnit);
    if (params.accountingBasis === 'direct' && !params.emissionsScope) {
        throw DomainError.invalidParams(
            'emissionsScope is required when accountingBasis is direct'
        );
    }
    if (
        params.accountingBasis !== 'direct' &&
        params.emissionsScope !== undefined &&
        params.emissionsScope !== 'scope2'
    ) {
        throw DomainError.invalidParams(
            'location-based and market-based calculations use scope2'
        );
    }
    const orgId = requireOrg(sender);
    const resolved = await resolver.resolveCarbonAccounting(repo, {
        ...params,
        orgId
    });
    if (!resolved.factor) {
        throw DomainError.notFound(
            'emission_factor',
            `${params.commodity}/${params.billedUnit}/${params.region}/${params.accountingBasis}`
        );
    }
    return computeCarbonAccounting({
        quantity: params.quantity,
        factor: resolved.factor,
        price: resolved.price,
        priceRequested: params.includeCarbonPrice === true
    });
}
