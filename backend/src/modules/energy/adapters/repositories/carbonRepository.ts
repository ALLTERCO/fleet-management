import {Injectable} from '@nestjs/common';

import {
    listLimit,
    mapFactor,
    mapPrice,
    page
} from '../../application/utils/energyCarbonRepository.util';

import type {
    CarbonAccountingBasis,
    CarbonEmissionsScope,
    CarbonPriceSpec,
    CarbonPriceType,
    EmissionFactorSpec
} from '@contracts/carbon.js';
import type {EnergyCommodity} from '@contracts/energy.js';
import type {
    CarbonDbCaller,
    EmissionFactorOverlapSelector
} from '../../application/types/energyCarbonRepository.types';
import type {
    CarbonListPage,
    CarbonListSelector,
    CarbonPriceRow,
    EmissionFactorRow
} from '../../application/types/energyCarbonRepositoryRepositories.types';

interface CarbonRepositoryDeps {
    callDb: CarbonDbCaller;
}

interface EmissionFactorSelector {
    commodity: EnergyCommodity;
    billedUnit: string;
    region: string;
    accountingBasis: CarbonAccountingBasis;
    emissionsScope?: CarbonEmissionsScope;
    from: string;
    to: string;
}

interface CarbonPriceSelector {
    scope: CarbonEmissionsScope;
    from: string;
    to: string;
    priceType?: CarbonPriceType;
}

@Injectable()
export class CarbonRepository {
    readonly #deps: CarbonRepositoryDeps;

    constructor(deps: CarbonRepositoryDeps) {
        this.#deps = deps;
    }

    async listFactors(
        org: string,
        selector: CarbonListSelector = {}
    ): Promise<CarbonListPage<Required<EmissionFactorSpec>>> {
        const limit = listLimit(selector);
        const result = await this.#deps.callDb(
            'organization.fn_emission_factor_list',
            {
                p_org: org,
                p_limit: limit + 1,
                p_before_id: selector.beforeId ?? null
            }
        );
        return page(
            ((result?.rows ?? []) as EmissionFactorRow[]).map(mapFactor),
            limit
        );
    }

    async addFactor(
        org: string,
        spec: EmissionFactorSpec
    ): Promise<Required<EmissionFactorSpec>> {
        const result = await this.#deps.callDb(
            'organization.fn_emission_factor_add',
            {p_org: org, p_payload: spec}
        );
        const row = result?.rows[0] as EmissionFactorRow | undefined;
        if (!row) throw new Error('emission factor insert returned no row');
        return mapFactor(row);
    }

    async resolveFactor(
        org: string,
        selector: EmissionFactorSelector
    ): Promise<Required<EmissionFactorSpec> | null> {
        const result = await this.#deps.callDb(
            'organization.fn_emission_factor_resolve',
            {
                p_org: org,
                p_commodity: selector.commodity,
                p_billed_unit: selector.billedUnit,
                p_region: selector.region,
                p_accounting_basis: selector.accountingBasis,
                p_emissions_scope: selector.emissionsScope ?? null,
                p_from: selector.from,
                p_to: selector.to
            }
        );
        const row = result?.rows[0] as EmissionFactorRow | undefined;
        return row ? mapFactor(row) : null;
    }

    async listOverlappingFactors(
        org: string,
        selector: EmissionFactorOverlapSelector
    ): Promise<Required<EmissionFactorSpec>[]> {
        const result = await this.#deps.callDb(
            'organization.fn_emission_factor_list_overlapping',
            {
                p_org: org,
                p_commodity: selector.commodity,
                p_billed_unit: selector.billedUnit,
                p_regions: [...new Set(selector.regions)],
                p_accounting_basis: selector.accountingBasis,
                p_emissions_scope: selector.emissionsScope,
                p_from: selector.from,
                p_to: selector.to
            }
        );
        return ((result?.rows ?? []) as EmissionFactorRow[]).map(mapFactor);
    }

    async listPrices(
        org: string,
        selector: CarbonListSelector = {}
    ): Promise<CarbonListPage<Required<CarbonPriceSpec>>> {
        const limit = listLimit(selector);
        const result = await this.#deps.callDb(
            'organization.fn_carbon_price_list',
            {
                p_org: org,
                p_limit: limit + 1,
                p_before_id: selector.beforeId ?? null
            }
        );
        return page(
            ((result?.rows ?? []) as CarbonPriceRow[]).map(mapPrice),
            limit
        );
    }

    async addPrice(
        org: string,
        spec: CarbonPriceSpec
    ): Promise<Required<CarbonPriceSpec>> {
        const result = await this.#deps.callDb(
            'organization.fn_carbon_price_add',
            {p_org: org, p_payload: spec}
        );
        const row = result?.rows[0] as CarbonPriceRow | undefined;
        if (!row) throw new Error('carbon price insert returned no row');
        return mapPrice(row);
    }

    async resolvePrice(
        org: string,
        selector: CarbonPriceSelector
    ): Promise<Required<CarbonPriceSpec> | null> {
        const result = await this.#deps.callDb(
            'organization.fn_carbon_price_resolve',
            {
                p_org: org,
                p_scope: selector.scope,
                p_from: selector.from,
                p_to: selector.to,
                p_price_type: selector.priceType ?? null
            }
        );
        const row = result?.rows[0] as CarbonPriceRow | undefined;
        return row ? mapPrice(row) : null;
    }
}
